/*! YouTube Pitch Changer 1.0.0 | onlinepitchchanger.com | GPL-2.0-or-later */
!function(){"use strict";
var t=["C","D♭","D","E♭","E","F","F♯","G","A♭","A","B♭","B"],
    e=["C","C♯","D","E♭","E","F","F♯","G","G♯","A","B♭","B"],
    a=["original pitch","a half step","a whole step","a minor third","a major third","a perfect fourth","a tritone","a perfect fifth","a minor sixth","a major sixth","a minor seventh","a major seventh","one octave"],
    o={
      singer:"Too high or too low? Lower 1–3 semitones for a song that strains at the top, raise it for one that sits too low; try −5 or +5 to swap between a male and a female key.",
      guitar:"Match the video to your capo or tuning: a guitarist in E♭ tuning sounds 1 semitone low, so press ♯ once to play along in standard tuning.",
      piano:"Shift the video into a key with fewer black keys while you learn, then practise it again at 0 in the original key.",
      vocal:"Put the teacher's exercises in your range: men following a female coach usually go −5 to −12, women following a male coach +5 to +12.",
      band:"Agree on one shift for the whole band, write it on the set list, and check the new key below before you rehearse.",
      theory:"Hear transposition at work: play the same passage at 0, +5 and +7 and listen how the melody keeps its shape in each key."
    };

function i(t){return 10*Math.round((110+1e3*(2048/t.sampleRate+(t.baseLatency||0)+(t.outputLatency||.04)))/10)}
function n(t){return t>0?"+"+t:t<0?"−"+Math.abs(t):"0"}

function r(t){
  if(t=(t||"").trim(),/^[A-Za-z0-9_-]{11}$/.test(t))return{id:t,t:0};
  var e;
  try{e=new URL(/^https?:\/\//i.test(t)?t:"https://"+t)}catch(t){return null}
  var a=e.hostname.replace(/^(www|m|music)\./,""),o="";
  if("youtu.be"===a)o=e.pathname.split("/")[1]||"";
  else if(/(^|\.)youtube(-nocookie)?\.com$/.test(a)){
    o=e.searchParams.get("v")||"";
    var i=e.pathname.match(/^\/(?:embed|shorts|live|v|e)\/([A-Za-z0-9_-]{11})/);
    !o&&i&&(o=i[1]);
  }
  if(!/^[A-Za-z0-9_-]{11}$/.test(o))return null;
  var n,r=e.searchParams.get("t")||e.searchParams.get("start")||"",s=0;
  return/^\d+$/.test(r)?s=+r:(n=r.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/))&&(s=3600*(+n[1]||0)+60*(+n[2]||0)+(+n[3]||0)),{id:o,t:s};
}

function cleanTitle(t){
  if(!t)return"";
  return t
    .replace(/\s*[\(\[][^\)\]]*(?:video|audio|remaster|lyric|visual|hd|4k|mv|official|version|explicit|clean)[^\)\]]*[\)\]]/gi,"")
    .replace(/\s*\|\s*.*$/g,"")
    .replace(/\s*-\s*Topic$/i,"")
    .trim();
}

function parseLRC(lrcText){
  if(!lrcText||typeof lrcText!=="string")return[];
  var lines=lrcText.split("\n"),result=[],timeRegex=/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for(var i=0;i<lines.length;i++){
    var line=lines[i].trim();if(!line)continue;
    timeRegex.lastIndex=0;var times=[],match,text=line;
    while((match=timeRegex.exec(line))!==null){
      var min=parseInt(match[1],10),sec=parseInt(match[2],10),ms=0;
      if(match[3])ms=match[3].length===1?parseInt(match[3],10)*100:match[3].length===2?parseInt(match[3],10)*10:parseInt(match[3],10);
      times.push(min*60+sec+ms/1000);
      text=text.replace(match[0],"");
    }
    text=text.trim();
    if(times.length>0&&text){
      for(var j=0;j<times.length;j++)result.push({time:times[j],text:text});
    }
  }
  result.sort(function(a,b){return a.time-b.time});
  return result;
}

var s={
  mobile:["Live pitch change needs a computer","Phones and tablets cannot share a tab's sound with a web page, so the pitch of a YouTube video cannot be changed live here. You can still watch the video, use AI Complete Voice Removal, and read lyrics."],
  firefox:["Firefox cannot share a tab's sound","Open this page in Chrome or Edge on your computer for tab capture, or use AI Complete Voice Removal right here!"],
  safari:["Safari cannot share a tab's sound","Open this page in Chrome or Edge on your computer for tab capture, or use AI Complete Voice Removal right here!"],
  old:["This browser cannot share a tab's sound","Update Chrome or Edge on your computer (version 109 or newer) for tab capture, or use AI Complete Voice Removal right here!"]
};

function d(t){
  var e,a,i=this;
  this.el=t;
  this.cfg=JSON.parse(t.getAttribute("data-cfg")||"{}");
  this.st=0;
  this.cents=0;
  this.key=null;
  this.player=null;
  this.vid="";
  this.live=null;
  this.orig=!1;
  this.vr=!0; // Default ON for complete voice removal!
  this.ready=!1;

  // AI Complete Voice Removal State (Streaming <audio> + AudioWorklet)
  this.aiVid="";
  this.aiState="idle"; // idle | running | loading | ready | error
  this.aiProgress=0;
  this.aiStage="";
  this.aiPollTimer=null;
  this.aiSyncTimer=null;
  this.aiCtx=null;
  this.aiNode=null;
  this.aiWorkletReady=!1;
  this.aiWorkletPromise=null;
  this.aiAudioEl=null;
  this.aiMediaSrc=null;
  this.aiOutGain=null;
  this.aiInstUrl=null;
  this.aiOrigUrl=null;
  this.aiStemUrls=null; // { vocals, drums, bass, other }
  this.aiStemEls=null;  // { vocals: Audio, drums: Audio, bass: Audio, other: Audio }
  this.aiStemGains=null;
  this.aiStemLevels={vocals:0,drums:100,bass:100,other:100};
  this.aiStemMode="inst"; // "inst" | "full" | "stems"
  this.aiActiveSrc="";
  this.aiPlaying=!1;
  this.aiLastSeekAt=0;
  this.aiOffset=0;
  this.aiGen=0;

  // Lyrics State
  this.lyrics=[];
  this.plainLyrics="";
  this.hasSynced=!1;
  this.lyricsOffset=0;
  this.activeLyricIndex=-1;
  this.lyricsTimer=null;
  this.currentTitle="";

  this.cap=(e=navigator.userAgent||"",a=navigator.mediaDevices,
    /Android|iPhone|iPad|iPod|Mobile/i.test(e)||/Macintosh/.test(e)&&navigator.maxTouchPoints>1?"mobile":
    /Firefox\//.test(e)?"firefox":
    /Safari\//.test(e)&&!/Chrome\/|Chromium\/|Edg\//.test(e)?"safari":
    a&&a.getDisplayMedia&&window.AudioWorkletNode&&(a.getSupportedConstraints?a.getSupportedConstraints():{}).suppressLocalAudioPlayback?"":"old");

  var n=function(e){return t.querySelector(e)};
  this.q=n;

  // Video Form
  n("[data-yt-form]").addEventListener("submit",function(t){
    t.preventDefault();
    i.ensureAiAudioCtx();
    i.load(n("[data-yt-url]").value);
  });

  // Pitch Controls
  [].forEach.call(t.querySelectorAll("[data-yt-step]"),function(t){
    t.addEventListener("click",function(){i.ensureAiAudioCtx();i.set(i.st+ +t.getAttribute("data-yt-step"))});
  });
  [].forEach.call(t.querySelectorAll("[data-yt-preset]"),function(t){
    t.addEventListener("click",function(){i.ensureAiAudioCtx();i.set(+t.getAttribute("data-yt-preset"))});
  });
  n("[data-yt-range]").addEventListener("input",function(t){i.ensureAiAudioCtx();i.set(+t.target.value)});
  n("[data-yt-cents]").addEventListener("input",function(t){i.ensureAiAudioCtx();i.cents=+t.target.value;i.render()});
  n("[data-yt-key]").addEventListener("change",function(t){var e=t.target.value;i.key=e?e.split("_").map(Number):null;i.render()});
  n("[data-yt-speed]").addEventListener("change",function(t){
    var spd=+t.target.value;
    if(i.player&&i.player.setPlaybackRate)i.player.setPlaybackRate(spd);
    if(i.aiPlaying)i.syncAiPlayback(!0);
  });
  n("[data-yt-use]").addEventListener("change",function(t){var e=o[t.target.value],a=n("[data-yt-tip]");a.hidden=!e;a.textContent=e||""});
  n("[data-yt-go]").addEventListener("click",function(){i.start()});
  n("[data-yt-stop]").addEventListener("click",function(){i.stop("Stopped tab capture.")});
  n("[data-yt-ab]").addEventListener("click",function(){i.setOrig(!i.orig)});

  // Complete Voice Removal Toggle
  var vrBtn=n("[data-yt-vr]");
  vrBtn&&vrBtn.addEventListener("click",function(){
    i.ensureAiAudioCtx();
    i.setVr(!i.vr);
  });

  // AI Audio Unmute button & automatic global gesture unlocker
  var unmuteBtn=n("[data-yt-ai-unmute]");
  unmuteBtn&&unmuteBtn.addEventListener("click",function(){
    i.ensureAiAudioCtx().then(function(){
      i.syncAiPlayback(!0);
      i.updateAiUI();
    });
  });
  var unlockCtx=function(){
    if(i.aiCtx&&i.aiCtx.state==="suspended"){
      i.aiCtx.resume().then(function(){
        if(i.aiState==="ready")i.syncAiPlayback(!0);
        i.updateAiUI();
      }).catch(function(){});
    }
  };
  document.addEventListener("pointerdown",unlockCtx,{passive:!0});
  document.addEventListener("keydown",unlockCtx,{passive:!0});

  // AI Audio Sync Nudge
  [].forEach.call(t.querySelectorAll("[data-yt-ai-nudge]"),function(btn){
    btn.addEventListener("click",function(){
      var val=parseFloat(btn.getAttribute("data-yt-ai-nudge"));
      i.aiOffset=Math.round((i.aiOffset+val)*10)/10;
      var out=n("[data-yt-ai-offset]");
      if(out)out.textContent=(i.aiOffset>0?"+":"")+i.aiOffset.toFixed(1)+"s";
      if(i.aiPlaying)i.syncAiPlayback(!0);
    });
  });

  // Lyrics Controls
  this.bindLyrics();

  // 4-Stem Split Mixer Controls
  this.bindStemMixer();

  window.addEventListener("pagehide",function(){i.stop();i.stopAiSource()});

  if(this.cap){
    var r=s[this.cap];
    n("[data-yt-alttitle]").textContent=r[0];
    n("[data-yt-alttext]").textContent=r[1];
    n("[data-yt-alt]").hidden=!1;
    n("[data-yt-go]").disabled=!0;
    n("[data-yt-go]").textContent="Tab pitch capture: Chrome or Edge on PC";
    this.status("AI Complete Voice Removal + Pitch Shift work in this browser automatically once a video loads.","");
  }
  this.render();
}

d.prototype.parse=r;

d.prototype.status=function(t,e){
  var a=this.q("[data-yt-status]");
  a.textContent=t;
  a.setAttribute("data-kind",e||"");
};

d.prototype.ratio=function(){
  return this.orig?1:Math.pow(2,(this.st+this.cents/100)/12);
};

d.prototype.set=function(t){
  this.st=Math.max(-12,Math.min(12,Math.round(t)));
  this.render();
};

d.prototype.setOrig=function(t){
  this.orig=!!t;
  this.render();
};

d.prototype.setVr=function(t){
  this.vr=!!t;
  if(this.vr){
    this.aiStemLevels.vocals=0;
    this.aiStemLevels.drums=100;
    this.aiStemLevels.bass=100;
    this.aiStemLevels.other=100;
  }else{
    this.aiStemLevels.vocals=100;
    this.aiStemLevels.drums=100;
    this.aiStemLevels.bass=100;
    this.aiStemLevels.other=100;
  }
  if(this.vr&&this.vid&&this.aiVid!==this.vid&&this.aiState!=="running"){
    this.startAiSeparation(this.vid);
  }
  this.updateStemMixerUI();
  this.render();
  this.syncAiAudioMode();
};

d.prototype.label=function(){
  var t=this.st,e=this.cents;
  return{
    big:n(t),
    unit:1===Math.abs(t)?"semitone":"semitones",
    ivl:0===t?e?"original key":"original pitch":a[Math.abs(t)]+(t>0?" up":" down"),
    c:e
  };
};

d.prototype.render=function(){
  var a=this.q,o=this.label(),r=this.st;
  a("[data-yt-st]").textContent=o.big;
  a("[data-yt-unit]").textContent=o.unit+(o.c?" "+n(o.c)+" cents":"");
  a("[data-yt-ivl]").textContent=o.ivl;
  a("[data-yt-range]").value=r;
  a("[data-yt-cout]").textContent=n(this.cents);
  [].forEach.call(this.el.querySelectorAll("[data-yt-preset]"),function(t){
    t.setAttribute("aria-pressed",+t.getAttribute("data-yt-preset")===r?"true":"false");
  });
  var s,d=this.key;
  if(d){
    var c=((d[0]+r)%12+12)%12,l=d[1]?e:t;
    s="New key: "+l[c]+(d[1]?" minor":" major")+(r?" (from "+l[d[0]]+(d[1]?" minor":" major")+")":" (unchanged)");
  }else s="New key: "+t[(r%12+12)%12]+" (if the song is in C)";
  a("[data-yt-newkey]").textContent=s;

  var h=a("[data-yt-ab]");
  h.setAttribute("aria-pressed",this.orig?"true":"false");
  h.textContent=this.orig?"Back to "+o.big+" st":"Hear original";

  // Vocal Reduce / Complete Voice Removal button & badge
  var vrEl=a("[data-yt-vr]");
  if(vrEl){
    vrEl.setAttribute("aria-pressed",this.vr?"true":"false");
    if(this.vr){
      if(this.aiState==="running"||this.aiState==="loading"){
        vrEl.innerHTML='<span>⏳ AI Removing Voice: <b>'+this.aiProgress+'%</b></span>';
      }else if(this.aiState==="ready"){
        vrEl.innerHTML='<span>✅ Complete Voice Removal: <b>ON (0% Vocal)</b></span>';
      }else{
        vrEl.innerHTML='<span>🤖 Complete Voice Removal: <b>ON</b></span>';
      }
    }else{
      vrEl.innerHTML='<span>🎤 Complete Voice Removal: <b>OFF</b> (Full Song)</span>';
    }
  }

  var vrBadge=a("[data-yt-vrbadge]");
  if(vrBadge){
    vrBadge.hidden=!(this.vr&&(this.aiState==="ready"||(this.live&&this.live.on)));
  }

  // Update AI Worklet pitch ratio if running
  if(this.aiNode){
    this.aiNode.port.postMessage({ratio:this.ratio(),vocalReduce:!1});
  }
  if(this.aiState==="ready"&&!this.live){
    this.syncAiAudioMode();
    if(this.vr){
      this.status("Active: 100% Voice-Free AI Instrumental (Key "+o.big+" st"+(o.c?", "+n(o.c)+" cents":"")+"). Zero vocal bleed!","live");
    }else if(this.ratio()!==1&&this.aiOrigUrl){
      this.status("Active: Full Song Pitch Shifted ("+o.big+" st). Toggle Complete Voice Removal ON for instrumental.","live");
    }else{
      this.status("Voice Removal OFF (playing full song). Toggle ON anytime for instant vocal removal.","");
    }
  }

  if(this.live){
    this.live.ctx&&(this.live.ms=i(this.live.ctx));
    this.live.node&&this.live.node.port.postMessage({ratio:this.ratio(),vocalReduce:this.vr});
    this.syncWin();
    if(this.live.on){
      var vrTag=this.vr?" · 🎤 Spectral Voice Cancel ON":"";
      this.status(this.orig?'Live: original pitch (A/B)'+vrTag+'. Press "Back to '+o.big+' st" to hear the change again.':"Live: "+o.big+" "+o.unit+(o.c?" "+n(o.c)+" cents":"")+vrTag+'. Sound plays through the "Pitch sound" window'+(this.live.ms?", about "+this.live.ms+" ms behind the picture.":"."),"live");
    }
  }
};

/* ==================== AI COMPLETE VOICE REMOVAL ENGINE ==================== */

d.prototype.ensureAiAudioCtx=function(){
  var self=this;
  var AC=window.AudioContext||window.webkitAudioContext;
  if(!AC)return Promise.reject(new Error("No AudioContext"));
  if(!this.aiCtx){
    this.aiCtx=new AC({latencyHint:"interactive"});
    this.aiAudioEl=new Audio();
    this.aiAudioEl.preload="auto";
    this.aiAudioEl.crossOrigin="anonymous";
    this.aiMediaSrc=this.aiCtx.createMediaElementSource(this.aiAudioEl);
    this.aiOutGain=this.aiCtx.createGain();
    this.aiOutGain.gain.value=1;

    // 4-Stem Split Mixer Audio Elements & Gain Nodes
    this.aiStemEls={};
    this.aiStemGains={};
    ["vocals","drums","bass","other"].forEach(function(key){
      var el=new Audio();
      el.preload="none";
      el.crossOrigin="anonymous";
      var src=self.aiCtx.createMediaElementSource(el);
      var gain=self.aiCtx.createGain();
      gain.gain.value=(self.aiStemLevels[key]||0)/100;
      src.connect(gain);
      gain.connect(self.aiOutGain);
      self.aiStemEls[key]=el;
      self.aiStemGains[key]=gain;
    });

    this.aiCtx.onstatechange=function(){self.updateAiUI()};
  }
  var p=this.aiCtx.state==="suspended"?this.aiCtx.resume().catch(function(){}):Promise.resolve();
  if(!this.aiWorkletPromise){
    var workletUrl=this.cfg.worklet+(this.cfg.worklet.indexOf("?")>=0?"&":"?")+"v=20261220";
    var timeoutP=new Promise(function(_,rej){setTimeout(function(){rej(new Error("worklet timeout"))},4000)});
    this.aiWorkletPromise=Promise.race([this.aiCtx.audioWorklet.addModule(workletUrl),timeoutP]).then(function(){
      self.aiNode=new AudioWorkletNode(self.aiCtx,"opc-yt-shifter",{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{fft:2048}});
      self.aiNode.port.postMessage({ratio:self.ratio(),vocalReduce:!1});
      self.aiMediaSrc.connect(self.aiOutGain);
      self.aiOutGain.connect(self.aiNode);
      self.aiNode.connect(self.aiCtx.destination);
      self.aiWorkletReady=!0;
    }).catch(function(err){
      console.warn("Worklet fallback to direct output:",err);
      try{
        self.aiMediaSrc.connect(self.aiOutGain);
        self.aiOutGain.connect(self.aiCtx.destination);
      }catch(e){}
      self.aiWorkletReady=!0;
    });
  }
  return p.then(function(){return self.aiWorkletPromise});
};

d.prototype.resetAiState=function(){
  var self=this;
  this.aiGen++;
  if(this.aiPollTimer){clearInterval(this.aiPollTimer);this.aiPollTimer=null}
  this.stopAiSyncLoop();
  this.stopAiSource();
  this.aiVid="";
  this.aiState="idle";
  this.aiProgress=0;
  this.aiStage="";
  this.aiInstUrl=null;
  this.aiOrigUrl=null;
  this.aiStemUrls=null;
  this.aiActiveSrc="";
  if(this.aiAudioEl){
    try{this.aiAudioEl.pause();this.aiAudioEl.removeAttribute("src");this.aiAudioEl.load()}catch(e){}
  }
  if(this.aiStemEls){
    ["vocals","drums","bass","other"].forEach(function(k){
      var el=self.aiStemEls[k];
      if(el){try{el.pause();el.removeAttribute("src");el.load()}catch(e){}}
    });
  }
  if(this.player&&this.player.unMute){try{this.player.unMute()}catch(e){}}
  this.updateAiUI();
  this.updateStemMixerUI();
};

d.prototype.startAiSeparation=function(vid){
  var self=this;
  if(!vid)return;
  var gen=++this.aiGen;
  if(this.aiPollTimer){clearInterval(this.aiPollTimer);this.aiPollTimer=null}
  this.stopAiSource();
  this.aiVid=vid;
  this.aiState="running";
  this.aiProgress=2;
  this.aiStage="Starting Hybrid Transformer Demucs 4-stem split...";
  this.aiInstUrl=null;
  this.aiOrigUrl=null;
  this.aiStemUrls=null;
  this.aiActiveSrc="";
  this.updateAiUI();
  this.updateStemMixerUI();
  this.render();

  fetch("/api/separate?id="+encodeURIComponent(vid))
    .then(function(r){return r.json()})
    .then(function(job){
      if(gen!==self.aiGen)return;
      if(job.error&&job.status==="error"){
        self.onAiError(job.error);
        return;
      }
      self.handleAiJobUpdate(job,gen);
      if(job.status==="running"){
        self.aiPollTimer=setInterval(function(){
          fetch("/api/separate-status?id="+encodeURIComponent(vid))
            .then(function(r){return r.json()})
            .then(function(st){
              if(gen!==self.aiGen)return;
              self.handleAiJobUpdate(st,gen);
            })
            .catch(function(){});
        },650);
      }
    })
    .catch(function(err){
      if(gen!==self.aiGen)return;
      self.onAiError("Server AI endpoint unreachable: "+err.message);
    });
};

d.prototype.handleAiJobUpdate=function(job,gen){
  if(gen!==this.aiGen)return;
  if(this.aiState==="loading"||this.aiState==="ready")return;
  this.aiProgress=typeof job.progress==="number"?job.progress:this.aiProgress;
  this.aiStage=job.stage||this.aiStage;

  if(job.status==="error"){
    if(this.aiPollTimer){clearInterval(this.aiPollTimer);this.aiPollTimer=null}
    this.onAiError(job.error||"AI separation failed");
    return;
  }

  if(job.status==="done"){
    if(this.aiPollTimer){clearInterval(this.aiPollTimer);this.aiPollTimer=null}
    this.aiState="loading";
    this.aiProgress=98;
    this.aiStage="Preparing pure 4-stem audio streams...";
    this.updateAiUI();
    this.render();
    this.loadAiStems(job,gen);
    return;
  }

  this.updateAiUI();
  this.render();
};

d.prototype.onAiError=function(msg){
  this.aiState="error";
  this.aiStage="AI unavailable ("+msg+"). Click 'Start live pitch change' below for live spectral vocal removal.";
  this.updateAiUI();
  this.render();
};

d.prototype.loadAiStems=function(job,gen){
  var self=this;
  var instUrl=job.instUrl;
  var origUrl=job.origUrl||null;
  this.ensureAiAudioCtx()
    .then(function(){
      if(gen!==self.aiGen)return;
      self.aiInstUrl=instUrl;
      self.aiOrigUrl=origUrl;
      self.aiStemUrls={
        vocals:job.vocalsUrl||null,
        drums:job.drumsUrl||null,
        bass:job.bassUrl||null,
        other:job.otherUrl||null
      };
      var targetUrl=self.vr?instUrl:(origUrl||instUrl);
      self.aiActiveSrc=targetUrl;
      self.aiAudioEl.src=targetUrl;
      self.aiAudioEl.load();

      return new Promise(function(resolve){
        var done=!1;
        var finish=function(){if(!done){done=!0;resolve()}};
        self.aiAudioEl.addEventListener("loadedmetadata",finish,{once:!0});
        self.aiAudioEl.addEventListener("canplay",finish,{once:!0});
        setTimeout(finish,2500);
      });
    })
    .then(function(){
      if(gen!==self.aiGen)return;
      self.aiState="ready";
      self.aiProgress=100;
      self.aiStage="✅ Ready: 4 clean stems split! Zero vocal-removal noise on music.";

      var baseName=(self.currentTitle?cleanTitle(self.currentTitle):"youtube-"+self.vid).replace(/[\\/:*?"<>|]+/g,"");
      var dl=self.q("[data-yt-ai-dl]");
      if(dl){
        dl.href=instUrl+"&download=1";
        dl.setAttribute("download",baseName+" (Instrumental).wav");
      }
      ["vocals","drums","bass","other"].forEach(function(k){
        var sdl=self.q('[data-stem-dl="'+k+'"]');
        var sUrl=self.aiStemUrls&&self.aiStemUrls[k];
        if(sdl&&sUrl){
          sdl.href=sUrl+"&download=1";
          sdl.setAttribute("download",baseName+" ("+k+").wav");
        }
      });

      self.updateAiUI();
      self.updateStemMixerUI();
      self.render();
      self.startAiSyncLoop();
      if(self.player&&typeof self.player.getPlayerState==="function"&&self.player.getPlayerState()===1){
        self.syncAiPlayback(!0);
      }
    })
    .catch(function(err){
      if(gen!==self.aiGen)return;
      self.onAiError("Audio init error: "+err.message);
    });
};

d.prototype.computeStemMode=function(){
  var L=this.aiStemLevels;
  if(L.vocals===0&&L.drums===100&&L.bass===100&&L.other===100)return"inst";
  if(L.vocals===100&&L.drums===100&&L.bass===100&&L.other===100)return"full";
  return"stems";
};

d.prototype.bindStemMixer=function(){
  var self=this,q=this.q;
  var applyPreset=function(name){
    self.ensureAiAudioCtx();
    if(name==="karaoke"){self.aiStemLevels={vocals:0,drums:100,bass:100,other:100};self.vr=!0}
    else if(name==="full"){self.aiStemLevels={vocals:100,drums:100,bass:100,other:100};self.vr=!1}
    else if(name==="vocals"){self.aiStemLevels={vocals:100,drums:0,bass:0,other:0};self.vr=!1}
    else if(name==="music"){self.aiStemLevels={vocals:0,drums:0,bass:0,other:100};self.vr=!0}
    else if(name==="rhythm"){self.aiStemLevels={vocals:0,drums:100,bass:100,other:0};self.vr=!0}
    self.updateStemMixerUI();
    self.render();
    self.syncAiAudioMode();
  };

  [].forEach.call(this.el.querySelectorAll("[data-yt-stem-preset]"),function(btn){
    btn.addEventListener("click",function(){applyPreset(btn.getAttribute("data-yt-stem-preset"))});
  });

  ["vocals","drums","bass","other"].forEach(function(k){
    var mBtn=q('[data-stem-mute="'+k+'"]');
    var sBtn=q('[data-stem-solo="'+k+'"]');
    var vInp=q('[data-stem-vol="'+k+'"]');

    mBtn&&mBtn.addEventListener("click",function(){
      self.ensureAiAudioCtx();
      self.aiStemLevels[k]=self.aiStemLevels[k]>0?0:100;
      if(k==="vocals")self.vr=(self.aiStemLevels.vocals===0);
      self.updateStemMixerUI();
      self.render();
      self.syncAiAudioMode();
    });

    sBtn&&sBtn.addEventListener("click",function(){
      self.ensureAiAudioCtx();
      var isSoloNow=self.aiStemLevels[k]===100&&["vocals","drums","bass","other"].every(function(o){return o===k||self.aiStemLevels[o]===0});
      if(isSoloNow){
        self.aiStemLevels={vocals:0,drums:100,bass:100,other:100};
        self.vr=!0;
      }else{
        self.aiStemLevels={vocals:0,drums:0,bass:0,other:0};
        self.aiStemLevels[k]=100;
        self.vr=(k!=="vocals");
      }
      self.updateStemMixerUI();
      self.render();
      self.syncAiAudioMode();
    });

    vInp&&vInp.addEventListener("input",function(){
      self.ensureAiAudioCtx();
      self.aiStemLevels[k]=+vInp.value;
      if(k==="vocals")self.vr=(self.aiStemLevels.vocals===0);
      self.updateStemMixerUI();
      self.render();
      self.syncAiAudioMode();
    });
  });
};

d.prototype.updateStemMixerUI=function(){
  var q=this.q,L=this.aiStemLevels;
  var card=q("[data-yt-stems-card]");
  if(card){
    card.hidden=(this.aiState!=="ready");
  }
  ["vocals","drums","bass","other"].forEach(function(k){
    var val=L[k];
    var pct=q('[data-stem-pct="'+k+'"]');
    var mBtn=q('[data-stem-mute="'+k+'"]');
    var sBtn=q('[data-stem-solo="'+k+'"]');
    var vInp=q('[data-stem-vol="'+k+'"]');
    if(pct)pct.textContent=val+"%";
    if(vInp&&+vInp.value!==val)vInp.value=val;
    if(mBtn){
      mBtn.classList.toggle("is-muted",val===0);
      mBtn.textContent=val===0?"Muted":"On";
    }
    if(sBtn){
      var soloed=val>0&&["vocals","drums","bass","other"].every(function(o){return o===k||L[o]===0});
      sBtn.classList.toggle("active",soloed);
    }
    if(this.aiStemGains&&this.aiStemGains[k]&&this.aiCtx){
      this.aiStemGains[k].gain.setTargetAtTime(val/100,this.aiCtx.currentTime,0.015);
    }
  },this);

  var activePreset=
    L.vocals===0&&L.drums===100&&L.bass===100&&L.other===100?"karaoke":
    L.vocals===100&&L.drums===100&&L.bass===100&&L.other===100?"full":
    L.vocals===100&&L.drums===0&&L.bass===0&&L.other===0?"vocals":
    L.vocals===0&&L.drums===0&&L.bass===0&&L.other===100?"music":
    L.vocals===0&&L.drums===100&&L.bass===100&&L.other===0?"rhythm":"";

  [].forEach.call(this.el.querySelectorAll("[data-yt-stem-preset]"),function(btn){
    btn.classList.toggle("active",btn.getAttribute("data-yt-stem-preset")===activePreset);
  });
};

d.prototype.updateAiUI=function(){
  var q=this.q;
  var wrap=q("[data-yt-aibar-wrap]");
  var fill=q("[data-yt-aibar-fill]");
  var st=q("[data-yt-ai-status]");
  var tools=q("[data-yt-ai-tools]");
  var unmute=q("[data-yt-ai-unmute]");

  if(wrap){
    wrap.hidden=(this.aiState==="idle");
  }
  if(fill){
    fill.style.width=Math.max(0,Math.min(100,this.aiProgress))+"%";
  }
  if(st){
    st.textContent=this.aiStage||"";
    st.setAttribute("data-kind",this.aiState==="ready"?"done":this.aiState==="error"?"error":"busy");
  }
  if(tools){
    tools.hidden=(this.aiState!=="ready");
  }
  if(unmute){
    var needMix=this.computeStemMode()!=="full"||this.ratio()!==1;
    var needUnlock=(this.aiState==="ready"&&needMix&&this.aiCtx&&this.aiCtx.state==="suspended");
    unmute.hidden=!needUnlock;
  }
};

d.prototype.stopAiSource=function(){
  var self=this;
  if(this.aiAudioEl&&!this.aiAudioEl.paused){
    try{this.aiAudioEl.pause()}catch(e){}
  }
  if(this.aiStemEls){
    ["vocals","drums","bass","other"].forEach(function(k){
      var el=self.aiStemEls[k];
      if(el&&!el.paused){try{el.pause()}catch(e){}}
    });
  }
  this.aiPlaying=!1;
};

d.prototype.syncAiAudioMode=function(){
  if(this.aiState!=="ready"||!this.player||!this.aiAudioEl)return;
  if(this.live&&this.live.on){
    this.stopAiSource();
    return;
  }
  var mode=this.computeStemMode();
  this.aiStemMode=mode;
  var useAiAudio=(mode!=="full")||(this.ratio()!==1&&!!this.aiOrigUrl);

  if(useAiAudio){
    if(mode==="stems"){
      if(!this.aiAudioEl.paused){try{this.aiAudioEl.pause()}catch(e){}}
    }else{
      var self=this;
      if(this.aiStemEls){
        ["vocals","drums","bass","other"].forEach(function(k){
          var el=self.aiStemEls[k];
          if(el&&!el.paused){try{el.pause()}catch(e){}}
        });
      }
      var wantSrc=(mode==="inst")?this.aiInstUrl:this.aiOrigUrl;
      if(wantSrc&&this.aiActiveSrc!==wantSrc){
        var curPos=this.player.getCurrentTime?this.player.getCurrentTime():this.aiAudioEl.currentTime;
        this.aiActiveSrc=wantSrc;
        this.aiAudioEl.src=wantSrc;
        this.aiAudioEl.load();
        try{this.aiAudioEl.currentTime=Math.max(0,(curPos||0)+this.aiOffset)}catch(e){}
        this.aiLastSeekAt=Date.now();
      }
    }
    if(this.aiCtx&&this.aiCtx.state==="running"){
      try{this.player.mute()}catch(e){}
    }
    if(this.player.getPlayerState&&this.player.getPlayerState()===1){
      this.syncAiPlayback(!0);
    }
  }else{
    this.stopAiSource();
    try{this.player.unMute()}catch(e){}
  }
  this.updateAiUI();
};

d.prototype.syncAiPlayback=function(forceRestart){
  var self=this;
  if(this.aiState!=="ready"||!this.aiAudioEl||!this.aiCtx||!this.player)return;
  if(this.live&&this.live.on){
    this.stopAiSource();
    return;
  }
  var state=this.player.getPlayerState?this.player.getPlayerState():-1;
  var mode=this.computeStemMode();
  this.aiStemMode=mode;
  var useAiAudio=(mode!=="full")||(this.ratio()!==1&&!!this.aiOrigUrl);

  if(state!==1||!useAiAudio){
    if(this.aiPlaying||!this.aiAudioEl.paused)this.stopAiSource();
    if(!useAiAudio&&this.player.unMute){try{this.player.unMute()}catch(e){}}
    return;
  }

  if(this.aiCtx.state==="suspended"){
    this.updateAiUI();
    return;
  }

  try{this.player.mute()}catch(e){}

  var ytTime=this.player.getCurrentTime?this.player.getCurrentTime():0;
  var targetOffset=Math.max(0,ytTime+this.aiOffset);
  var spd=this.player.getPlaybackRate?this.player.getPlaybackRate():1;
  var nowMs=Date.now();

  if(mode==="stems"&&this.aiStemEls&&this.aiStemUrls){
    if(!this.aiAudioEl.paused){try{this.aiAudioEl.pause()}catch(e){}}
    ["vocals","drums","bass","other"].forEach(function(k){
      var el=self.aiStemEls[k];
      var gain=self.aiStemGains[k];
      var lvl=self.aiStemLevels[k];
      var url=self.aiStemUrls[k];
      if(gain)gain.gain.setTargetAtTime(lvl/100,self.aiCtx.currentTime,0.015);
      if(!el||!url)return;
      if(lvl===0){
        if(!el.paused){try{el.pause()}catch(e){}}
        return;
      }
      if(!el.getAttribute("data-loaded-src")||el.getAttribute("data-loaded-src")!==url){
        el.setAttribute("data-loaded-src",url);
        el.src=url;
        el.load();
      }
      if(el.playbackRate!==spd){try{el.playbackRate=spd}catch(e){}}
      var sDrift=Math.abs((el.currentTime||0)-targetOffset);
      if(el.paused){
        if(el.readyState>=1){try{el.currentTime=targetOffset}catch(e){}}
        el.play().catch(function(){});
      }else if((forceRestart&&sDrift>0.15)||(!forceRestart&&sDrift>0.45&&nowMs-self.aiLastSeekAt>900)){
        if(el.readyState>=1){try{el.currentTime=targetOffset}catch(e){};self.aiLastSeekAt=nowMs}
      }
    });
    this.aiPlaying=!0;
    return;
  }

  var wantSrc=(mode==="inst")?this.aiInstUrl:this.aiOrigUrl;
  if(wantSrc&&this.aiActiveSrc!==wantSrc){
    this.aiActiveSrc=wantSrc;
    this.aiAudioEl.src=wantSrc;
    this.aiAudioEl.load();
    forceRestart=!0;
  }

  if(this.aiAudioEl.playbackRate!==spd){
    try{this.aiAudioEl.playbackRate=spd}catch(e){}
  }

  if(this.aiAudioEl.duration&&targetOffset>=this.aiAudioEl.duration){
    this.stopAiSource();
    return;
  }

  var drift=Math.abs((this.aiAudioEl.currentTime||0)-targetOffset);
  if(this.aiAudioEl.paused){
    if(this.aiAudioEl.readyState>=1){
      try{this.aiAudioEl.currentTime=targetOffset}catch(e){}
      this.aiLastSeekAt=nowMs;
    }
    this.aiAudioEl.play().catch(function(){});
    this.aiPlaying=!0;
  }else if((forceRestart&&drift>0.12)||(!forceRestart&&drift>0.45&&nowMs-this.aiLastSeekAt>900)){
    if(this.aiAudioEl.readyState>=1){
      try{this.aiAudioEl.currentTime=targetOffset}catch(e){}
      this.aiLastSeekAt=nowMs;
    }
  }
};

d.prototype.startAiSyncLoop=function(){
  var self=this;
  this.stopAiSyncLoop();
  this.aiSyncTimer=setInterval(function(){
    if(self.aiState==="ready"&&self.player){
      self.syncAiPlayback(!1);
    }
  },100);
};

d.prototype.stopAiSyncLoop=function(){
  if(this.aiSyncTimer){
    clearInterval(this.aiSyncTimer);
    this.aiSyncTimer=null;
  }
};

/* ==================== KARAOKE LYRICS MANAGEMENT ==================== */

d.prototype.bindLyrics=function(){
  var self=this,q=this.q;

  [].forEach.call(this.el.querySelectorAll("[data-yt-lrc-nudge]"),function(btn){
    btn.addEventListener("click",function(){
      var val=btn.getAttribute("data-yt-lrc-nudge");
      if(val==="0")self.lyricsOffset=0;
      else self.lyricsOffset=Math.round((self.lyricsOffset+parseFloat(val))*10)/10;
      var out=q("[data-yt-lrc-offset]");
      if(out)out.textContent=(self.lyricsOffset>0?"+":"")+self.lyricsOffset.toFixed(1)+"s";
      if(self.player&&typeof self.player.getCurrentTime==="function"){
        self.updateLyricsHighlight(self.player.getCurrentTime());
      }
    });
  });

  [].forEach.call(this.el.querySelectorAll("[data-yt-lrc-size]"),function(btn){
    btn.addEventListener("click",function(){
      var size=btn.getAttribute("data-yt-lrc-size");
      var vp=q("[data-yt-lrc-viewport]");
      if(vp)vp.setAttribute("data-size",size);
      [].forEach.call(self.el.querySelectorAll("[data-yt-lrc-size]"),function(b){b.classList.remove("active")});
      btn.classList.add("active");
    });
  });

  var sToggle=q("[data-yt-lrc-search-toggle]");
  var sBar=q("[data-yt-lrc-search-bar]");
  if(sToggle&&sBar){
    sToggle.addEventListener("click",function(){
      sBar.hidden=!sBar.hidden;
      if(!sBar.hidden){
        var inp=q("[data-yt-lrc-query]");
        if(inp){inp.value=cleanTitle(self.currentTitle||"");inp.focus()}
      }
    });
  }
  var sCancel=q("[data-yt-lrc-search-cancel]");
  if(sCancel&&sBar){sCancel.addEventListener("click",function(){sBar.hidden=!0})}

  var sDo=q("[data-yt-lrc-search-do]");
  if(sDo){
    sDo.addEventListener("click",function(){
      var inp=q("[data-yt-lrc-query]");
      if(inp&&inp.value.trim())self.fetchLyrics(inp.value.trim());
    });
    var inp=q("[data-yt-lrc-query]");
    inp&&inp.addEventListener("keydown",function(e){
      if(e.key==="Enter"){
        e.preventDefault();
        if(inp.value.trim())self.fetchLyrics(inp.value.trim());
      }
    });
  }

  var cToggle=q("[data-yt-lrc-custom-toggle]");
  var cBar=q("[data-yt-lrc-custom-bar]");
  if(cToggle&&cBar){
    cToggle.addEventListener("click",function(){
      cBar.hidden=!cBar.hidden;
      if(!cBar.hidden){
        var ta=q("[data-yt-lrc-custom-text]");
        if(ta)ta.focus();
      }
    });
  }
  var cCancel=q("[data-yt-lrc-custom-cancel]");
  if(cCancel&&cBar){cCancel.addEventListener("click",function(){cBar.hidden=!0})}

  var cApply=q("[data-yt-lrc-custom-apply]");
  if(cApply&&cBar){
    cApply.addEventListener("click",function(){
      var ta=q("[data-yt-lrc-custom-text]");
      if(ta&&ta.value.trim()){
        var parsed=parseLRC(ta.value.trim());
        if(parsed.length>0)self.setSyncedLyrics(ta.value.trim(),"Custom LRC Lyrics");
        else self.setPlainLyrics(ta.value.trim(),"Custom Plain Lyrics");
        cBar.hidden=!0;
      }
    });
  }
};

d.prototype.fetchLyrics=function(query){
  var self=this,q=this.q;
  if(!query)return;
  var badge=q("[data-yt-lyrics-badge]");
  if(badge){
    badge.setAttribute("data-state","loading");
    badge.textContent="Searching lyrics…";
  }

  var apiUrl="/api/lyrics?q="+encodeURIComponent(query);
  var fallbackUrl="https://lrclib.net/api/search?q="+encodeURIComponent(query);

  fetch(apiUrl)
    .catch(function(){return fetch(fallbackUrl)})
    .then(function(res){
      if(!res.ok)throw new Error("HTTP "+res.status);
      return res.json();
    })
    .then(function(items){
      if(!Array.isArray(items)||items.length===0){
        var parts=query.split(/[-–—]/);
        if(parts.length>1){
          var subQuery=parts[1].trim()+" "+parts[0].trim();
          return fetch("/api/lyrics?q="+encodeURIComponent(subQuery))
            .catch(function(){return fetch("https://lrclib.net/api/search?q="+encodeURIComponent(subQuery))})
            .then(function(r){return r.json()})
            .then(function(subItems){
              if(Array.isArray(subItems)&&subItems.length>0)return self.processLyricsResults(subItems,query);
              self.showNoLyrics(query);
            });
        }
        self.showNoLyrics(query);
        return;
      }
      self.processLyricsResults(items,query);
    })
    .catch(function(){self.showNoLyrics(query)});
};

d.prototype.processLyricsResults=function(items,query){
  var self=this,q=this.q,best=null;
  for(var i=0;i<items.length;i++){
    if(items[i].syncedLyrics){best=items[i];break}
  }
  if(!best&&items.length>0)best=items[0];

  if(best){
    var titleDisplay=(best.artistName?best.artistName+" – ":"")+best.trackName;
    var tEl=q("[data-yt-lyrics-title]");
    if(tEl)tEl.textContent=titleDisplay;

    if(best.syncedLyrics)self.setSyncedLyrics(best.syncedLyrics,titleDisplay);
    else if(best.plainLyrics)self.setPlainLyrics(best.plainLyrics,titleDisplay);
    else self.showNoLyrics(query);

    var rBox=q("[data-yt-lyrics-results]");
    if(rBox&&items.length>1){
      rBox.innerHTML="";
      items.slice(0,6).forEach(function(item){
        var div=document.createElement("div");
        div.className="opc-yt-lrc-result-item";
        div.innerHTML='<span><strong>'+(item.trackName||"")+'</strong> — '+(item.artistName||"")+'</span><span>'+(item.syncedLyrics?'<b style="color:#38bdf8">Synced</b>':'Plain')+'</span>';
        div.onclick=function(){
          var name=(item.artistName?item.artistName+" – ":"")+item.trackName;
          if(item.syncedLyrics)self.setSyncedLyrics(item.syncedLyrics,name);
          else if(item.plainLyrics)self.setPlainLyrics(item.plainLyrics,name);
          rBox.hidden=!0;
        };
        rBox.appendChild(div);
      });
      rBox.hidden=!1;
    }
  }else{
    self.showNoLyrics(query);
  }
};

d.prototype.showNoLyrics=function(query){
  var q=this.q,badge=q("[data-yt-lyrics-badge]");
  if(badge){badge.setAttribute("data-state","idle");badge.textContent="No lyrics found"}
  var content=q("[data-yt-lrc-content]");
  if(content){
    content.innerHTML='<div class="opc-yt-lrc-empty"><p class="opc-yt-lrc-empty-msg">No automatic lyrics found for “'+(query||"this song")+'”.</p><p class="opc-yt-lrc-empty-sub">Click <b>🔍 Search</b> above to search with alternate spelling or artist name, or click <b>✏️ Custom</b> to paste your lyrics!</p></div>';
  }
};

d.prototype.setSyncedLyrics=function(lrcText,name){
  this.lyrics=parseLRC(lrcText);
  this.hasSynced=!0;
  this.activeLyricIndex=-1;
  var q=this.q,badge=q("[data-yt-lyrics-badge]");
  if(badge){
    badge.setAttribute("data-state","synced");
    badge.textContent="🎤 Synced Karaoke Lyrics ("+this.lyrics.length+" lines)";
  }
  if(name){var tEl=q("[data-yt-lyrics-title]");if(tEl)tEl.textContent=name}
  this.renderLyrics();
  if(this.player&&typeof this.player.getCurrentTime==="function"){
    this.updateLyricsHighlight(this.player.getCurrentTime());
  }
};

d.prototype.setPlainLyrics=function(text,name){
  this.lyrics=[];
  this.plainLyrics=text;
  this.hasSynced=!1;
  this.activeLyricIndex=-1;
  var q=this.q,badge=q("[data-yt-lyrics-badge]");
  if(badge){badge.setAttribute("data-state","plain");badge.textContent="📄 Plain Lyrics"}
  if(name){var tEl=q("[data-yt-lyrics-title]");if(tEl)tEl.textContent=name}
  this.renderPlainLyrics();
};

d.prototype.renderLyrics=function(){
  var self=this,q=this.q,content=q("[data-yt-lrc-content]");
  if(!content)return;
  content.innerHTML="";
  this.lyrics.forEach(function(item,idx){
    var line=document.createElement("div");
    line.className="opc-yt-lrc-line";
    line.setAttribute("data-idx",idx);
    line.setAttribute("data-time",item.time);
    line.textContent=item.text;
    line.addEventListener("click",function(){
      if(self.player&&typeof self.player.seekTo==="function"){
        var target=Math.max(0,item.time-self.lyricsOffset);
        self.player.seekTo(target,!0);
        if(self.aiState==="ready")self.syncAiPlayback(!0);
      }
    });
    content.appendChild(line);
  });
};

d.prototype.renderPlainLyrics=function(){
  var q=this.q,content=q("[data-yt-lrc-content]");
  if(!content)return;
  content.innerHTML="";
  this.plainLyrics.split("\n").forEach(function(str){
    var p=document.createElement("div");
    p.className="opc-yt-lrc-line";
    p.textContent=str.trim()||"\u00A0";
    content.appendChild(p);
  });
};

d.prototype.updateLyricsHighlight=function(currentTime){
  if(!this.hasSynced||!this.lyrics||this.lyrics.length===0)return;
  var adjTime=currentTime+this.lyricsOffset,targetIdx=-1;
  for(var i=0;i<this.lyrics.length;i++){
    if(this.lyrics[i].time<=adjTime)targetIdx=i;
    else break;
  }
  if(targetIdx!==this.activeLyricIndex){
    this.activeLyricIndex=targetIdx;
    var content=this.q("[data-yt-lrc-content]"),vp=this.q("[data-yt-lrc-viewport]");
    if(content&&vp){
      var activeEl=content.querySelector(".opc-yt-lrc-line.is-active");
      if(activeEl)activeEl.classList.remove("is-active");
      if(targetIdx>=0){
        var newActive=content.querySelector('.opc-yt-lrc-line[data-idx="'+targetIdx+'"]');
        if(newActive){
          newActive.classList.add("is-active");
          var offset=newActive.offsetTop-(vp.clientHeight/2)+(newActive.clientHeight/2);
          vp.scrollTo({top:Math.max(0,offset),behavior:"smooth"});
        }
      }
    }
  }
};

d.prototype.startLyricsTracking=function(){
  var self=this;
  if(this.lyricsTimer)clearInterval(this.lyricsTimer);
  this.lyricsTimer=setInterval(function(){
    if(self.player&&typeof self.player.getCurrentTime==="function"&&typeof self.player.getPlayerState==="function"){
      if(self.player.getPlayerState()===1){
        self.updateLyricsHighlight(self.player.getCurrentTime());
      }
    }
  },100);
};

d.prototype.stopLyricsTracking=function(){
  if(this.lyricsTimer){clearInterval(this.lyricsTimer);this.lyricsTimer=null}
};

/* ==================== YOUTUBE VIDEO LOADER & WORKLET ==================== */

var c=null;
function l(){
  [].forEach.call(document.querySelectorAll("[data-opc-yt]"),function(t){
    t.opcYt||(t.opcYt=new d(t));
  });
}

d.prototype.load=function(t){
  var e=this,a=this.q,o=r(t),i=a("[data-yt-urlmsg]"),n=a("[data-yt-url]");
  if(!o){
    n.setAttribute("aria-invalid","true");
    i.setAttribute("data-kind","error");
    i.textContent=t.trim()?"That is not a YouTube video link. Copy the address of the video (youtube.com/watch?v=…, youtu.be/…, a Shorts link) or its 11-character ID.":"Paste a YouTube link first.";
    return!1;
  }
  n.removeAttribute("aria-invalid");
  i.setAttribute("data-kind","");
  i.textContent="Loading YouTube player & AI complete vocal remover…";
  this.vid=o.id;
  this.ready=!1;
  this.currentTitle="";
  a("[data-yt-vid]").textContent=o.id;
  a("[data-yt-vtitle]").textContent="";
  a("[data-yt-vinfo]").hidden=!1;

  // Reset and start AI Complete Vocal Removal if enabled
  this.resetAiState();
  if(this.vr){
    this.startAiSeparation(o.id);
  }

  // Reset lyrics
  var badge=a("[data-yt-lyrics-badge]");
  if(badge){badge.setAttribute("data-state","loading");badge.textContent="Fetching video info…"}

  fetch("/api/yt-meta?id="+encodeURIComponent(o.id))
    .then(function(r){return r.json()})
    .then(function(meta){
      if(meta&&meta.title){
        e.currentTitle=meta.title;
        a("[data-yt-vtitle]").textContent=meta.title;
        e.fetchLyrics(cleanTitle(meta.title));
      }
    })
    .catch(function(){});

  var s=a("[data-yt-player]");
  if(this.player&&this.player.loadVideoById){
    this.player.loadVideoById({videoId:o.id,startSeconds:o.t});
    return!0;
  }

  s.innerHTML="<div></div>";
  (window.YT&&window.YT.Player?Promise.resolve(window.YT):c||(c=new Promise(function(t,e){
    var a=window.onYouTubeIframeAPIReady,o=!1;
    window.onYouTubeIframeAPIReady=function(){
      o=!0;
      if("function"==typeof a)try{a()}catch(t){}
      t(window.YT);
    };
    var i=document.createElement("script");
    i.src="https://www.youtube.com/iframe_api";
    i.async=!0;
    i.onerror=function(){c=null;e(new Error("api"))};
    document.head.appendChild(i);
    setTimeout(function(){if(!o){c=null;e(new Error("timeout"))}},12e3);
  }))).then(function(t){
    e.player=new t.Player(s.firstChild,{
      host:"https://www.youtube-nocookie.com",
      videoId:o.id,
      width:"100%",
      height:"100%",
      playerVars:{
        playsinline:1,
        rel:0,
        start:o.t||void 0,
        origin:location.origin,
        cc_load_policy:1
      },
      events:{
        onReady:function(){e.onReady()},
        onStateChange:function(t){
          if(t.data===1){
            e.startLyricsTracking();
            if(e.aiState==="ready")e.syncAiPlayback(!0);
          }else{
            e.stopLyricsTracking();
            if(e.aiPlaying)e.stopAiSource();
          }
          if(1===t.data||5===t.data||-1===t.data)e.onReady();
        },
        onError:function(t){e.onError(t.data)}
      }
    });
  },function(){
    s.innerHTML='<iframe title="YouTube video player" src="https://www.youtube-nocookie.com/embed/'+o.id+'?playsinline=1&rel=0&cc_load_policy=1'+(o.t?'&start='+o.t:'')+'" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>';
    i.textContent="Video loaded (basic player: YouTube controls script was blocked).";
    e.ready=!0;
    e.q("[data-yt-go]").disabled=!!e.cap;
  });
  return!0;
};

d.prototype.onReady=function(){
  var t=this.player,e=this.q,a=t&&t.getVideoData?t.getVideoData():{};
  if(a&&a.title){
    e("[data-yt-vtitle]").textContent=a.title;
    if(!this.currentTitle){
      this.currentTitle=a.title;
      this.fetchLyrics(cleanTitle(a.title));
    }
  }
  if(!this.ready){
    this.ready=!0;
    e("[data-yt-urlmsg]").textContent="Video loaded! Press Play in the video. AI Complete Voice Removal removes 100% of vocals automatically.";
    var o=e("[data-yt-speed]"),i=t.getAvailablePlaybackRates?t.getAvailablePlaybackRates():[];
    o.disabled=!1;
    [].forEach.call(o.options,function(t){t.disabled=i.length>0&&i.indexOf(+t.value)<0});
  }
};

d.prototype.onError=function(t){
  var e={
    2:"That link does not contain a valid video ID.",
    5:"This video cannot play in an embedded player.",
    100:"Video not found: it was removed or is private.",
    101:"The owner does not allow this video to play on other websites, so the embedded player is blocked.",
    150:"The owner does not allow this video to play on other websites, so the embedded player is blocked."
  }[t]||"YouTube could not play this video here (error "+t+").";
  var a=this.q("[data-yt-urlmsg]");
  a.textContent=e;
  a.setAttribute("data-kind","error");
  this.ready=!1;
};

d.prototype.start=function(){
  var t=this;
  if(this.cap)return this.status(s[this.cap][1],"error"),Promise.resolve(!1);
  if(this.live)return Promise.resolve(!0);
  if(this.aiPlaying)this.stopAiSource();
  var e=window.open("","opc_yt_sound","popup=yes,width=400,height=340,left="+Math.max(0,(screen.availWidth||1200)-440)+",top=90");
  return e?(
    this.live={win:e,on:!1},
    this.buildWin(e),
    this.status("Choose “Allow” in the browser's sharing box and keep “Also share tab audio” switched on.","busy"),
    this.q("[data-yt-go]").hidden=!0,
    this.q("[data-yt-liverow]").hidden=!1,
    navigator.mediaDevices.getDisplayMedia({
      video:{frameRate:1,width:320,height:180,displaySurface:"browser"},
      audio:{suppressLocalAudioPlayback:!0,echoCancellation:!1,noiseSuppression:!1,autoGainControl:!1},
      preferCurrentTab:!0,
      selfBrowserSurface:"include",
      surfaceSwitching:"exclude",
      systemAudio:"exclude",
      monitorTypeSurfaces:"exclude"
    }).then(function(e){
      var a=t.live;
      if(!a)return e.getTracks().forEach(function(t){t.stop()}),!1;
      a.stream=e;
      var o=e.getAudioTracks()[0],n=e.getVideoTracks()[0],r=n&&n.getSettings?n.getSettings().displaySurface:"browser";
      if(!o)return t.stop("No sound was shared. Press Start again and keep “Also share tab audio” switched on.","error"),!1;
      if(r&&"browser"!==r)return t.stop("Please share this tab, not a window or the whole screen. Press Start again.","error"),!1;
      n&&(n.enabled=!1);
      o.addEventListener("ended",function(){t.stop("Sharing ended. The video plays at its original pitch again.")});
      var s=a.win;
      if(!s||s.closed)return t.stop('The "Pitch sound" window was closed. Press Start again and keep it open.',"error"),!1;
      var d=new s.AudioContext({latencyHint:"interactive"});
      return a.ctx=d,d.onstatechange=function(){t.syncWin()},d.audioWorklet.addModule(t.cfg.worklet).then(function(){
        if(!t.live)return!1;
        var o=d.createMediaStreamSource(e),n=new s.AudioWorkletNode(d,"opc-yt-shifter",{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{fft:2048}});
        n.port.postMessage({ratio:t.ratio(),vocalReduce:t.vr});
        o.connect(n);
        n.connect(d.destination);
        a.src=o;
        a.node=n;
        a.on=!0;
        a.ms=i(d);
        a.poll=setInterval(function(){a.win&&!a.win.closed||t.stop('The "Pitch sound" window was closed, so the pitch change stopped.')},500);
        "running"!==d.state&&d.resume().catch(function(){});
        setTimeout(function(){t.syncWin()},300);
        t.render();
        return!0;
      })
    }).catch(function(e){
      var a=e&&e.name;
      return t.stop("NotAllowedError"===a?"Sharing was cancelled. Press Start again and choose “Allow” (keep “Also share tab audio” on).":"NotSupportedError"===a||"TypeError"===a?s.old[1]:"The live pitch change could not start ("+(a||"error")+"). Reload the page and try again.","error"),!1;
    })
  ):(
    this.status('Your browser blocked the small "Pitch sound" window. Allow pop-ups for this site, then press Start again.',"error"),
    Promise.resolve(!1)
  );
};

d.prototype.stop=function(t,e){
  var a=this.live;
  if(a){
    this.live=null;
    a.poll&&clearInterval(a.poll);
    try{a.node&&(a.node.port.postMessage({stop:1}),a.node.disconnect())}catch(t){}
    try{a.src&&a.src.disconnect()}catch(t){}
    a.stream&&a.stream.getTracks().forEach(function(t){t.stop()});
    try{a.ctx&&a.ctx.close()}catch(t){}
    try{a.win&&!a.win.closed&&a.win.close()}catch(t){}
  }
  this.orig=!1;
  var o=this.q;
  o&&(o("[data-yt-go]").hidden=!1,o("[data-yt-liverow]").hidden=!0,t&&this.status(t,e||""),this.render());
  if(this.aiState==="ready")this.syncAiAudioMode();
};

d.prototype.buildWin=function(t){
  var e=this,a=t.document;
  a.open();
  a.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pitch & Karaoke Sound – keep open</title><style>body{margin:0;font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#0f172a;color:#e2e8f0}main{padding:16px}h1{font-size:17px;margin:0 0 4px;color:#fff}p{margin:0 0 10px;font-size:14px}.row{display:flex;align-items:center;gap:8px;margin:8px 0 10px}button{font:inherit;font-weight:800;border:0;border-radius:12px;cursor:pointer;min-height:46px}.st{min-width:60px;font-size:32px;background:#1e293b;color:#fff}.st:hover{background:#334155}.big{flex:1;text-align:center}.big b{display:block;font-size:38px;line-height:1.1;color:#fff}.big span{font-size:14px;color:#bae6fd}.on{width:100%;background:#0067ff;color:#fff;font-size:17px;margin:0 0 10px}.on:hover{background:#0052cc}.sm{background:#1e293b;color:#fff;padding:0 10px;font-size:13px;flex:1;white-space:nowrap;display:flex;align-items:center;justify-content:center}.sm:hover{background:#334155}.sm[aria-pressed=true]{background:#22b8f0;color:#0f172a}.ok{color:#86efac}.warn{color:#fcd34d}</style></head><body><main><h1>YouTube Pitch & Karaoke: sound</h1><p id="s">Waiting for the tab sound…</p><button type="button" class="on" id="on" hidden>Turn on the sound</button><div class="row"><button type="button" class="st" id="dn" aria-label="Lower 1 semitone">♭</button><div class="big" aria-live="polite"><b id="v">0</b><span id="u">semitones</span></div><button type="button" class="st" id="up" aria-label="Raise 1 semitone">♯</button></div><div class="row"><button type="button" class="sm" id="vr" aria-pressed="false">🎤 Voice: Full</button><button type="button" class="sm" id="ab" aria-pressed="false">Hear orig</button><button type="button" class="sm" id="x">Stop</button></div><p style="font-size:13px;color:#94a3b8">Keep this window open while you watch. Closing it stops live audio.</p></main></body></html>');
  a.close();
  var o=function(t){return a.getElementById(t)};
  o("dn").onclick=function(){e.set(e.st-1)};
  o("up").onclick=function(){e.set(e.st+1)};
  o("vr").onclick=function(){e.setVr(!e.vr)};
  o("ab").onclick=function(){e.setOrig(!e.orig)};
  o("x").onclick=function(){e.stop("Stopped tab capture.")};
  o("on").onclick=function(){var t=e.live;t&&t.ctx&&t.ctx.resume().then(function(){e.syncWin()})};
  try{t.focus()}catch(t){}
};

d.prototype.syncWin=function(){
  var t=this.live,e=t&&t.win;
  if(e&&!e.closed){
    var a=e.document,o=function(t){return a.getElementById(t)},i=this.label();
    if(o("v")){
      o("v").textContent=this.orig?"0":i.big;
      o("u").textContent=this.orig?"original (A/B)":i.unit+(i.c?" "+n(i.c)+" cents":"");
      o("ab").setAttribute("aria-pressed",this.orig?"true":"false");
      if(o("vr")){
        o("vr").setAttribute("aria-pressed",this.vr?"true":"false");
        o("vr").textContent=this.vr?"🎤 Voice: Muted":"🎤 Voice: Full";
      }
      var r=t.ctx&&"running"===t.ctx.state;
      o("on").hidden=!t.ctx||r;
      var s=o("s");
      if(t.on&&r){
        s.className="ok";
        s.textContent="Live: playing"+(this.vr?" · Spectral Voice Cancel":"")+(t.ms?" (delay ~"+t.ms+" ms)":".");
      }else if(t.on){
        s.className="warn";
        s.textContent="Press “Turn on the sound” once.";
      }
    }
  }
};

"loading"===document.readyState?document.addEventListener("DOMContentLoaded",l):l();
}();
