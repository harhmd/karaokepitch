const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

const PORT = process.env.PORT || 3001;
const PUBLIC_DIR = path.resolve(__dirname);
const CACHE_ROOT = process.env.KP_CACHE_DIR || 'D:\\karaokepitch_cache';
const STEMS_DIR = path.join(CACHE_ROOT, 'stems');
const SEPARATOR_SCRIPT = path.join(PUBLIC_DIR, 'ai_separator.py');

try {
  fs.mkdirSync(STEMS_DIR, { recursive: true });
} catch (e) {}

const separationJobs = new Map();
let activeProcess = null; // { id, proc, watchdog }

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm'
};

function sendJson(res, status, data, cacheControl = 'no-cache') {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheControl
  });
  res.end(JSON.stringify(data));
}

function getStemPaths(id) {
  return {
    inst: path.join(STEMS_DIR, `${id}_inst.wav`),
    vocals: path.join(STEMS_DIR, `${id}_vocals.wav`),
    drums: path.join(STEMS_DIR, `${id}_drums.wav`),
    bass: path.join(STEMS_DIR, `${id}_bass.wav`),
    other: path.join(STEMS_DIR, `${id}_other.wav`),
    orig: path.join(STEMS_DIR, `${id}_orig.wav`)
  };
}

function areStemsCached(paths) {
  return ['inst', 'vocals', 'drums', 'bass', 'other'].every((k) => {
    try {
      return fs.existsSync(paths[k]) && fs.statSync(paths[k]).size > 1024;
    } catch (e) {
      return false;
    }
  });
}

function buildStemUrls(id, paths) {
  return {
    instUrl: `/api/stem?id=${encodeURIComponent(id)}&type=inst`,
    vocalsUrl: `/api/stem?id=${encodeURIComponent(id)}&type=vocals`,
    drumsUrl: `/api/stem?id=${encodeURIComponent(id)}&type=drums`,
    bassUrl: `/api/stem?id=${encodeURIComponent(id)}&type=bass`,
    otherUrl: `/api/stem?id=${encodeURIComponent(id)}&type=other`,
    origUrl: paths && fs.existsSync(paths.orig) ? `/api/stem?id=${encodeURIComponent(id)}&type=orig` : `/api/stem?id=${encodeURIComponent(id)}&type=orig`
  };
}

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      proc.kill('SIGKILL');
    }
  } catch (e) {
    try { proc.kill(); } catch (_) {}
  }
}

function cancelActiveJob(reason) {
  if (!activeProcess) return;
  const { id, proc, watchdog } = activeProcess;
  activeProcess = null;
  if (watchdog) clearTimeout(watchdog);
  killProcessTree(proc);
  const oldJob = separationJobs.get(id);
  if (oldJob && oldJob.status === 'running') {
    oldJob.status = 'error';
    oldJob.error = reason || 'Cancelled by newer video';
    oldJob.stage = oldJob.error;
  }
}

function startSeparationJob(id, force) {
  const existing = separationJobs.get(id);
  if (existing && existing.status === 'running') {
    return existing;
  }

  const paths = getStemPaths(id);
  if (!force && areStemsCached(paths)) {
    const doneJob = {
      id,
      status: 'done',
      progress: 100,
      stage: '4-Stem AI split & pure instrumental ready (cached)!',
      ...buildStemUrls(id, paths)
    };
    console.log(`[AI] Cache hit for ${id}`);
    separationJobs.set(id, doneJob);
    return doneJob;
  }

  // Cancel any previous running separation so GPU VRAM never deadlocks
  if (activeProcess && activeProcess.id !== id) {
    console.log(`[AI] Cancelling previous job ${activeProcess.id} in favor of ${id}`);
    cancelActiveJob('Superseded by new video');
  }

  const job = {
    id,
    status: 'running',
    progress: 2,
    stage: 'Starting AI 4-stem splitter...',
    ...buildStemUrls(id, null),
    error: null
  };
  separationJobs.set(id, job);

  const args = [SEPARATOR_SCRIPT, '--youtube', id, '--id', id];
  if (force) args.push('--force');

  console.log(`[AI] Starting 4-stem separation for ${id}`);
  const proc = spawn('python', args, {
    env: {
      ...process.env,
      KP_CACHE_DIR: CACHE_ROOT,
      TORCH_HOME: path.join(CACHE_ROOT, 'torch'),
      HF_HOME: path.join(CACHE_ROOT, 'hf'),
      HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
      TEMP: path.join(CACHE_ROOT, 'tmp'),
      TMP: path.join(CACHE_ROOT, 'tmp')
    },
    windowsHide: true
  });

  const entry = { id, proc, watchdog: null };
  activeProcess = entry;

  function resetWatchdog() {
    if (entry.watchdog) clearTimeout(entry.watchdog);
    entry.watchdog = setTimeout(() => {
      if (job.status === 'running') {
        console.error(`[AI] Watchdog timeout for ${id}`);
        job.status = 'error';
        job.error = 'AI separation timed out waiting for progress';
        job.stage = job.error;
        if (activeProcess === entry) activeProcess = null;
        killProcessTree(proc);
      }
    }, 120000);
  }
  resetWatchdog();

  let stdoutBuf = '';
  let stderrBuf = '';

  proc.stdout.on('data', (chunk) => {
    resetWatchdog();
    stdoutBuf += chunk.toString();
    const lines = stdoutBuf.split('\n');
    stdoutBuf = lines.pop();
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed);
        if (typeof msg.progress === 'number') job.progress = msg.progress;
        if (msg.stage) job.stage = msg.stage;
        if (msg.done) job.status = 'done';
      } catch (e) {}
    }
  });

  proc.stderr.on('data', (chunk) => {
    resetWatchdog();
    stderrBuf += chunk.toString();
  });

  proc.on('close', (code) => {
    if (entry.watchdog) clearTimeout(entry.watchdog);
    if (activeProcess === entry) activeProcess = null;
    if (job.status === 'error') return;

    if (code === 0 && fs.existsSync(paths.inst)) {
      job.status = 'done';
      job.progress = 100;
      if (!job.stage || job.progress < 100) {
        job.stage = '100% voice-free AI instrumental ready!';
      }
      console.log(`[AI] Completed ${id}: ${job.stage}`);
    } else if (job.status !== 'done') {
      job.status = 'error';
      let errMsg = `Separator exited with code ${code}`;
      const errLines = stderrBuf.trim().split('\n');
      for (let i = errLines.length - 1; i >= 0; i--) {
        try {
          const parsed = JSON.parse(errLines[i]);
          if (parsed.error) {
            errMsg = parsed.error;
            break;
          }
        } catch (e) {}
      }
      if (errMsg.startsWith('Separator exited') && stderrBuf.trim()) {
        errMsg = stderrBuf.trim().slice(-400);
      }
      job.error = errMsg;
      job.stage = `AI separation failed: ${errMsg}`;
      console.error(`[AI] Failed ${id}: ${errMsg}`);
    }
  });

  proc.on('error', (err) => {
    if (entry.watchdog) clearTimeout(entry.watchdog);
    if (activeProcess === entry) activeProcess = null;
    job.status = 'error';
    job.error = err.message;
    job.stage = `Failed to launch Python AI separator: ${err.message}`;
  });

  return job;
}

const server = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);

  if (reqPath === '/api/lyrics') {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    const q = urlObj.searchParams.get('q');
    if (!q) {
      return sendJson(res, 400, { error: 'Missing query parameter q' });
    }
    fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': 'KaraokePitch/1.0 (https://github.com/harhmd/karaokepitch)' },
      signal: AbortSignal.timeout(8000)
    })
      .then(r => r.json())
      .then(data => sendJson(res, 200, data, 'public, max-age=3600'))
      .catch(err => sendJson(res, 502, { error: err.message }));
    return;
  }

  if (reqPath === '/api/yt-meta') {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    const id = urlObj.searchParams.get('id');
    if (!id) {
      return sendJson(res, 400, { error: 'Missing id parameter' });
    }
    fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(id)}&format=json`, {
      signal: AbortSignal.timeout(8000)
    })
      .then(r => r.json())
      .then(data => sendJson(res, 200, data, 'public, max-age=86400'))
      .catch(err => sendJson(res, 502, { error: err.message }));
    return;
  }

  if (reqPath === '/api/separate') {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    const id = (urlObj.searchParams.get('id') || '').trim();
    const force = urlObj.searchParams.get('force') === '1';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
      return sendJson(res, 400, { error: 'Invalid 11-character YouTube video ID' });
    }
    const job = startSeparationJob(id, force);
    return sendJson(res, 200, job);
  }

  if (reqPath === '/api/separate-status') {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    const id = (urlObj.searchParams.get('id') || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
      return sendJson(res, 400, { error: 'Invalid video ID' });
    }
    const existing = separationJobs.get(id);
    if (existing) return sendJson(res, 200, existing);

    const paths = getStemPaths(id);
    if (areStemsCached(paths)) {
      return sendJson(res, 200, {
        id,
        status: 'done',
        progress: 100,
        stage: '4-Stem AI split & pure instrumental ready (cached)!',
        ...buildStemUrls(id, paths)
      });
    }
    return sendJson(res, 200, { id, status: 'idle', progress: 0, stage: 'Not started' });
  }

  if (reqPath === '/api/stem') {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    const id = (urlObj.searchParams.get('id') || '').trim();
    const rawType = urlObj.searchParams.get('type');
    const validTypes = ['inst', 'vocals', 'drums', 'bass', 'other', 'orig'];
    const type = validTypes.includes(rawType) ? rawType : 'inst';
    const download = urlObj.searchParams.get('download') === '1';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Invalid video ID');
    }
    const paths = getStemPaths(id);
    const stemPath = paths[type];
    fs.stat(stemPath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Stem not found');
      }
      const range = req.headers.range;
      const commonHeaders = {
        'Content-Type': 'audio/wav',
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400'
      };
      if (download) {
        commonHeaders['Content-Disposition'] = `attachment; filename="karaokepitch-${id}-${type}.wav"`;
      }
      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stats.size - 1;
        if (isNaN(start) || start >= stats.size || end >= stats.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stats.size}` });
          return res.end();
        }
        res.writeHead(206, {
          ...commonHeaders,
          'Content-Range': `bytes ${start}-${end}/${stats.size}`,
          'Content-Length': (end - start) + 1
        });
        fs.createReadStream(stemPath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          ...commonHeaders,
          'Content-Length': stats.size
        });
        fs.createReadStream(stemPath).pipe(res);
      }
    });
    return;
  }

  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  const filePath = path.join(PUBLIC_DIR, reqPath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('403 Forbidden');
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('404 Not Found');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`🎤 KaraokePitch server running at http://localhost:${PORT}`);
});
