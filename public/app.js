import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ================= [추후 .glb 3D 에셋 교체용 매니페스트] =================
// 나중에 public/assets/ 폴더에 .glb 파일을 넣고 아래 null을 '/assets/파일명.glb'로 바꾸면 자동 적용됩니다.
const ASSET_MANIFEST = {
  avatars: {
    default: null // 예: '/assets/avatar_default.glb'
  },
  instruments: {
    acoustic: null,  // 예: '/assets/guitar_acoustic.glb'
    electric: null,  // 예: '/assets/guitar_electric.glb'
    bass: null,      // 예: '/assets/guitar_bass.glb'
    classical: null, // 예: '/assets/guitar_classical.glb'
    ukulele: null,   // 예: '/assets/ukulele.glb'
    listener: null   // 예: '/assets/drink_cup.glb'
  }
};

const INSTRUMENT_META = {
  acoustic:  { label: '통기타',   icon: '🎸', color: 0xd97706 },
  electric:  { label: '일렉기타', icon: '⚡', color: 0xe11d48 },
  bass:      { label: '베이스',   icon: '🎸', color: 0x2563eb },
  classical: { label: '클래식',   icon: '🎻', color: 0xb45309 },
  ukulele:   { label: '우쿨렐레', icon: '🏝️', color: 0xf59e0b },
  listener:  { label: '청취자',   icon: '🎧', color: 0x38bdf8 }
};

const REACTION_EMOJI = {
  clap: '👏',
  heart: '❤️',
  note: '🎵',
  fire: '🔥',
  encore: '🎤'
};

// ================= [터치 기기 감지] =================
const IS_TOUCH = window.matchMedia('(hover: none) and (pointer: coarse)').matches ||
  (/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent || '') && navigator.maxTouchPoints > 0);
if (IS_TOUCH) document.body.classList.add('is-touch');

// ================= [DOM 참조] =================
const $ = (id) => document.getElementById(id);

const canvasEl = $('threeCanvas');
const labelLayer = $('labelLayer');
const remoteAudioContainer = $('remoteAudioContainer');
const toastContainer = $('toastContainer');

const hudNickname = $('hudNickname');
const hudInstrumentBadge = $('hudInstrumentBadge');
const hudOnlineCount = $('hudOnlineCount');
const stageBanner = $('stageBanner');
const stageBannerTitle = $('stageBannerTitle');
const stageBannerSub = $('stageBannerSub');

const btnOnlineList = $('btnOnlineList');
const btnCameraMode = $('btnCameraMode');
const btnFocusStage = $('btnFocusStage');
const btnSkyToggle = $('btnSkyToggle');
const btnProfile = $('btnProfile');
const btnSettings = $('btnSettings');

const chatLog = $('chatLog');
const chatInput = $('chatInput');
const btnSendChat = $('btnSendChat');

const btnMicToggle = $('btnMicToggle');
const micIcon = $('micIcon');
const micLabel = $('micLabel');
const micMeterFill = $('micMeterFill');
const btnPerfMode = $('btnPerfMode');
const perfLabel = $('perfLabel');
const btnSitToggle = $('btnSitToggle');

const authModal = $('authModal');
const authMsg = $('authMsg');
const loginSection = $('loginSection');
const registerSection = $('registerSection');
const recoverySection = $('recoverySection');

const onlineModal = $('onlineModal');
const onlineModalTitle = $('onlineModalTitle');
const onlineUserList = $('onlineUserList');

const profileModal = $('profileModal');
const stageBoardModal = $('stageBoardModal');
const settingsModal = $('settingsModal');

// ================= [전역 앱 상태] =================
let socket = null;
let myId = null;
let myNickname = '게스트';
let myProfile = {
  instrument: 'acoustic',
  bio: '',
  avatar: { shirtColor: '#f59e0b', pantsColor: '#334155', hairColor: '#1e1b18', skinColor: '#f4cba4', modelKey: 'default' },
  prefs: { muteOthersInPerf: false, cameraMode: 'third' }
};

let worldBounds = { minX: -32, maxX: 32, minZ: -15.5, maxZ: 24 };
let stageZone = { cx: 0, cz: -9.5, halfW: 5.2, halfD: 3.6 };
let stageBoard = {
  title: '🎸 콩나물무침 한강 오픈마이크',
  subtitle: '누구나 무대에 올라 연주하거나 돗자리에서 감상해보세요!'
};

// id -> { data, group, parts, labelEl, chatBubbleEl, namePlateEl, badgeEl, targetPos, targetRotY, walkTime }
const avatarMap = new Map();

// 카메라 & 시점 상태
const CAMERA_ORDER = ['third', 'first', 'quarter'];
const CAMERA_LABELS = { third: '🎥 3인칭', first: '👀 1인칭', quarter: '🗺️ 쿼터뷰' };
let cameraMode = 'third';
let focusTarget = null; // null | 'stage' | socketId
let camYaw = 0;         // 0이면 북쪽(-Z, 무대·한강 방향)을 바라봄
let camPitch = 0.34;
let camDistance = 8.2;

// 하늘 시간대 상태
const SKY_ORDER = ['day', 'sunset', 'night'];
const SKY_LABELS = { day: '☀️ 낮', sunset: '🌅 노을', night: '🌙 야경' };
let skyMood = 'day';

// 입력 상태
const keys = { w: false, a: false, s: false, d: false, ArrowUp: false, ArrowDown: false, ArrowLeft: false, ArrowRight: false };
const joyVec = { x: 0, y: 0, active: false };
let isMySitting = false;
let lastMoveSentAt = 0;
let wasMovingLastFrame = false;

// ================= [유틸: 토스트 / 채팅 로그 / 모달 관리] =================
function showToast(text, duration = 2800) {
  const div = document.createElement('div');
  div.className = 'toast-item';
  div.textContent = text;
  toastContainer.appendChild(div);
  setTimeout(() => div.remove(), duration);
}

let chatFadeTimer = null;
function wakeChatLog() {
  chatLog.classList.remove('faded');
  if (chatFadeTimer) clearTimeout(chatFadeTimer);
  if (document.activeElement === chatInput) return;
  chatFadeTimer = setTimeout(() => {
    if (document.activeElement !== chatInput) chatLog.classList.add('faded');
  }, 6000);
}

function appendChat(author, text, isSystem = false) {
  const line = document.createElement('div');
  line.className = isSystem ? 'chat-line system' : 'chat-line';
  if (isSystem) {
    line.textContent = text;
  } else {
    const safeAuthor = document.createElement('span');
    safeAuthor.className = 'author';
    safeAuthor.textContent = `${author}:`;
    line.appendChild(safeAuthor);
    line.appendChild(document.createTextNode(text));
  }
  chatLog.appendChild(line);
  while (chatLog.children.length > 50) chatLog.removeChild(chatLog.firstChild);
  chatLog.scrollTop = chatLog.scrollHeight;
  wakeChatLog();
}

function isBlockingModalOpen() {
  return [authModal, onlineModal, profileModal, stageBoardModal, settingsModal]
    .some((el) => el && !el.classList.contains('hidden'));
}

function closeAllModals() {
  let closed = false;
  [onlineModal, profileModal, stageBoardModal, settingsModal].forEach((el) => {
    if (el && !el.classList.contains('hidden')) {
      el.classList.add('hidden');
      closed = true;
    }
  });
  return closed;
}

document.querySelectorAll('.btn-close[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = btn.getAttribute('data-close');
    $(targetId)?.classList.add('hidden');
  });
});

// ================= [WebRTC 초고음질 오디오 엔진 (MIC ON/OFF + 연주모드)] =================
const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

class KongmuAudioEngine {
  constructor() {
    this.micOn = false;
    this.perfMode = false;
    this.selectedDeviceId = '';
    this.masterVolume = 1.0;
    this.muteOthersInPerf = false;

    this.localStream = null;
    this.audioCtx = null;
    this.micSourceNode = null;
    this.analyser = null;
    this.meterData = null;

    this.peers = new Map();
  }

  ensureAudioContext() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        try {
          this.audioCtx = new Ctx();
        } catch (err) {
          console.warn('AudioContext 생성 실패:', err);
        }
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
  }

  // 일반 대화모드는 브라우저 기본 협상 유지, 연주모드일 때만 스테레오/고비트레이트 튜닝
  mungeOpusSdp(sdp, isPerf) {
    if (!sdp || !isPerf) return sdp;
    const lines = sdp.split('\r\n');
    let opusPayload = null;

    for (const line of lines) {
      const m = line.match(/^a=rtpmap:(\d+)\s+opus\/48000\/2/i);
      if (m) {
        opusPayload = m[1];
        break;
      }
    }
    if (!opusPayload) return sdp;

    const params = 'minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=510000;cbr=1;usedtx=0';
    let replaced = false;
    const out = lines.map((line) => {
      if (line.startsWith(`a=fmtp:${opusPayload} `)) {
        replaced = true;
        return `a=fmtp:${opusPayload} ${params}`;
      }
      return line;
    });

    if (!replaced) {
      const idx = out.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
      if (idx !== -1) out.splice(idx + 1, 0, `a=fmtp:${opusPayload} ${params}`);
    }
    return out.join('\r\n');
  }

  async refreshMicDevices() {
    const select = $('micDeviceSelect');
    if (!select || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const prev = this.selectedDeviceId || select.value;
      select.innerHTML = '<option value="">기본 마이크 장치</option>';
      inputs.forEach((dev, i) => {
        const opt = document.createElement('option');
        opt.value = dev.deviceId;
        opt.textContent = dev.label || `마이크 입력 #${i + 1}`;
        if (dev.deviceId === prev) opt.selected = true;
        select.appendChild(opt);
      });
    } catch (err) {
      console.warn('마이크 목록 조회 실패:', err);
    }
  }

  async acquireMicStream() {
    this.stopLocalStream();
    const audioConstraints = this.perfMode
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
          sampleRate: { ideal: 48000 },
          latency: { ideal: 0.01 }
        }
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        };

    if (this.selectedDeviceId) {
      audioConstraints.deviceId = { exact: this.selectedDeviceId };
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
    this.localStream = stream;

    this.ensureAudioContext();
    if (this.audioCtx) {
      this.micSourceNode = this.audioCtx.createMediaStreamSource(stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.micSourceNode.connect(this.analyser);
      this.meterData = new Uint8Array(this.analyser.frequencyBinCount);
    }

    await this.refreshMicDevices();
    return stream;
  }

  stopLocalStream() {
    if (this.micSourceNode) {
      try { this.micSourceNode.disconnect(); } catch (_) {}
      this.micSourceNode = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.analyser = null;
    this.meterData = null;
    micMeterFill.style.width = '0%';
  }

  async setMicOn(nextOn) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('이 브라우저에서는 마이크 기능을 지원하지 않습니다. (HTTPS 접속 필요)');
      return;
    }

    this.unlockPlayback();

    if (nextOn) {
      try {
        await this.acquireMicStream();
        this.micOn = true;
        // 마이크 권한 허용 후 내부 IP 후보를 다시 잡기 위해 ICE 재시작 포함 재협상
        await this.syncLocalTrackToAllPeers(true, true);
        showToast(this.perfMode
          ? '🎸 마이크 ON (연주모드: 초고음질 원음 송출 중)'
          : '🎙️ 마이크 ON (대화모드: 잡음·에코 제거 적용)');
      } catch (err) {
        console.error('마이크 권한 오류:', err);
        this.micOn = false;
        this.stopLocalStream();
        showToast('마이크 권한이 거부되었거나 장치를 찾을 수 없습니다.');
      }
    } else {
      this.micOn = false;
      this.stopLocalStream();
      await this.syncLocalTrackToAllPeers(false, false);
      showToast('🔇 마이크가 꺼졌습니다.');
    }

    this.updateRemoteMuteAndVolume();
    this.syncButtonsAndServer();
  }

  async setPerfMode(nextPerf) {
    this.perfMode = Boolean(nextPerf);
    this.unlockPlayback();

    if (this.micOn) {
      try {
        await this.acquireMicStream();
        await this.syncLocalTrackToAllPeers(true, false);
        showToast(this.perfMode
          ? '🎸 연주모드 ON — 보정 OFF · 48kHz 스테레오 초고음질 원음!'
          : '🗣️ 연주모드 OFF — 일반 대화모드로 복귀');
      } catch (err) {
        console.error('연주모드 전환 오류:', err);
        showToast('오디오 모드 전환 중 오류가 발생했습니다.');
      }
    } else {
      showToast(this.perfMode
        ? '🎸 연주모드 예약됨 — MIC를 켜면 바로 초고음질 원음으로 송출됩니다.'
        : '🗣️ 일반 대화모드로 설정되었습니다.');
    }

    this.updateRemoteMuteAndVolume();
    this.syncButtonsAndServer();
  }

  async changeMicDevice(deviceId) {
    this.selectedDeviceId = deviceId || '';
    if (this.micOn) {
      try {
        await this.acquireMicStream();
        await this.syncLocalTrackToAllPeers(false, false);
        showToast('🎙️ 선택한 마이크 장치로 즉시 전환했습니다.');
      } catch (err) {
        showToast('선택한 마이크 장치를 열 수 없습니다.');
      }
    }
  }

  setMasterVolume(vol) {
    this.masterVolume = Math.max(0, Math.min(1.5, vol));
    this.updateRemoteMuteAndVolume();
  }

  setMuteOthersInPerf(enabled) {
    this.muteOthersInPerf = Boolean(enabled);
    this.updateRemoteMuteAndVolume();
  }

  updateRemoteMuteAndVolume() {
    const shouldMuteOthers = this.muteOthersInPerf && this.micOn && this.perfMode;
    this.peers.forEach((entry) => {
      if (entry.audioEl) {
        entry.audioEl.muted = shouldMuteOthers;
        try { entry.audioEl.volume = Math.min(1, this.masterVolume); } catch (_) {}
      }
    });
  }

  unlockPlayback() {
    this.ensureAudioContext();
    const shouldMuteOthers = this.muteOthersInPerf && this.micOn && this.perfMode;
    this.peers.forEach((entry) => {
      if (entry.audioEl) {
        entry.audioEl.muted = shouldMuteOthers;
        try { entry.audioEl.volume = Math.min(1, this.masterVolume); } catch (_) {}
        entry.audioEl.play().then(() => {
          entry.playBlocked = false;
        }).catch(() => {
          entry.playBlocked = true;
        });
      }
    });
  }

  syncButtonsAndServer() {
    btnMicToggle.classList.toggle('on', this.micOn);
    micIcon.textContent = this.micOn ? '🎙️' : '🔇';
    micLabel.textContent = this.micOn ? 'MIC ON' : 'MIC OFF';

    btnPerfMode.classList.toggle('on', this.perfMode);
    perfLabel.textContent = this.perfMode ? '연주모드 ON' : '연주모드 OFF';

    if (socket && myId) {
      socket.emit('audioState', { micOn: this.micOn, perfMode: this.perfMode });
    }
  }

  getAudioTransceiver(pc) {
    return pc.getTransceivers().find(
      (t) => (t.sender && t.sender.track && t.sender.track.kind === 'audio') ||
             (t.receiver && t.receiver.track && t.receiver.track.kind === 'audio')
    );
  }

  createPeerConnection(peerId, isInitiator = false) {
    if (this.peers.has(peerId)) return this.peers.get(peerId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry = {
      pc,
      audioEl: null,
      stream: null,
      makingOffer: false,
      iceQueue: [],
      hasRemoteTrack: false,
      playBlocked: false
    };
    this.peers.set(peerId, entry);

    if (isInitiator) {
      const track = this.localStream ? this.localStream.getAudioTracks()[0] : null;
      if (track) {
        pc.addTrack(track, this.localStream);
      } else {
        pc.addTransceiver('audio', { direction: 'sendrecv' });
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && socket) {
        socket.emit('webrtc:ice-candidate', { targetId: peerId, candidate: e.candidate });
      }
    };

    pc.ontrack = (e) => {
      const remoteStream = (e.streams && e.streams[0]) ? e.streams[0] : new MediaStream([e.track]);
      entry.stream = remoteStream;
      entry.hasRemoteTrack = true;

      if (!entry.audioEl) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.setAttribute('playsinline', '');
        audio.setAttribute('webkit-playsinline', '');
        remoteAudioContainer.appendChild(audio);
        entry.audioEl = audio;
      }
      entry.audioEl.srcObject = remoteStream;
      this.updateRemoteMuteAndVolume();
      entry.audioEl.play().then(() => {
        entry.playBlocked = false;
      }).catch(() => {
        entry.playBlocked = true;
        showToast('🔇 브라우저가 소리를 막았습니다. 화면을 한 번 터치하거나 [⚙️ 설정 → 🔊 소리 강제 재생]을 눌러주세요.');
      });
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        showToast('⚠️ 네트워크 차단으로 오디오 연결에 실패했습니다. [⚙️ 설정 → 오디오 진단]을 확인해 주세요.');
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'closed') {
        this.removePeer(peerId);
      }
    };

    return entry;
  }

  async flushIceQueue(entry) {
    if (!entry || !entry.pc.remoteDescription) return;
    while (entry.iceQueue.length > 0) {
      const cand = entry.iceQueue.shift();
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (_) {}
    }
  }

  async applySenderBitrate(sender) {
    if (!sender || typeof sender.getParameters !== 'function') return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      params.encodings[0].maxBitrate = this.perfMode ? 510000 : 64000;
      await sender.setParameters(params);
    } catch (_) {}
  }

  async sendOfferToPeer(peerId, iceRestart = false) {
    if (!socket || peerId === myId) return;
    const entry = this.createPeerConnection(peerId, true);
    const pc = entry.pc;
    if (entry.makingOffer) return;

    try {
      entry.makingOffer = true;
      const tr = this.getAudioTransceiver(pc);
      if (tr) {
        tr.direction = 'sendrecv';
      } else {
        const track = this.localStream ? this.localStream.getAudioTracks()[0] : null;
        if (track) pc.addTrack(track, this.localStream);
        else pc.addTransceiver('audio', { direction: 'sendrecv' });
      }
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      offer.sdp = this.mungeOpusSdp(offer.sdp, this.perfMode);
      await pc.setLocalDescription(offer);
      socket.emit('webrtc:offer', { targetId: peerId, sdp: pc.localDescription });
    } catch (err) {
      console.warn('WebRTC offer 생성 오류:', err);
    } finally {
      entry.makingOffer = false;
    }
  }

  async handleOffer(fromId, sdp) {
    if (!socket || fromId === myId) return;
    const entry = this.createPeerConnection(fromId, false);
    const pc = entry.pc;

    try {
      if (pc.signalingState !== 'stable') {
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      await this.flushIceQueue(entry);

      const tr = this.getAudioTransceiver(pc);
      const localTrack = this.localStream ? this.localStream.getAudioTracks()[0] : null;
      if (tr) {
        tr.direction = 'sendrecv';
        if (localTrack) await tr.sender.replaceTrack(localTrack);
      } else if (localTrack) {
        pc.addTrack(localTrack, this.localStream);
      }

      const answer = await pc.createAnswer();
      answer.sdp = this.mungeOpusSdp(answer.sdp, this.perfMode);
      await pc.setLocalDescription(answer);
      socket.emit('webrtc:answer', { targetId: fromId, sdp: pc.localDescription });

      const audioSender = tr ? tr.sender : pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
      await this.applySenderBitrate(audioSender);
      if (entry.audioEl) entry.audioEl.play().catch(() => {});
    } catch (err) {
      console.warn('WebRTC offer 처리 오류:', err);
    }
  }

  async handleAnswer(fromId, sdp) {
    const entry = this.peers.get(fromId);
    if (!entry) return;
    try {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await this.flushIceQueue(entry);
      }
      const audioSender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
      await this.applySenderBitrate(audioSender);
    } catch (err) {
      console.warn('WebRTC answer 처리 오류:', err);
    }
  }

  async handleIceCandidate(fromId, candidate) {
    if (!candidate) return;
    const entry = this.createPeerConnection(fromId, false);
    if (!entry.pc.remoteDescription) {
      entry.iceQueue.push(candidate);
      return;
    }
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (_) {}
  }

  async syncLocalTrackToAllPeers(renegotiate = false, iceRestart = false) {
    // 라운지에 있는 모든 상대와 피어 연결이 누락되지 않도록 보정
    for (const id of avatarMap.keys()) {
      if (id !== myId && !this.peers.has(id)) {
        this.createPeerConnection(id, true);
      }
    }

    const newTrack = this.localStream ? this.localStream.getAudioTracks()[0] : null;
    for (const [peerId, entry] of this.peers.entries()) {
      const pc = entry.pc;
      const tr = this.getAudioTransceiver(pc);
      if (tr) {
        tr.direction = 'sendrecv';
        try {
          await tr.sender.replaceTrack(newTrack);
          if (newTrack) await this.applySenderBitrate(tr.sender);
        } catch (err) {
          console.warn('replaceTrack 오류:', err);
        }
      } else if (newTrack) {
        const sender = pc.addTrack(newTrack, this.localStream);
        await this.applySenderBitrate(sender);
      }

      if (renegotiate) {
        await this.sendOfferToPeer(peerId, iceRestart);
      }
    }
  }

  async reconnectAllPeers() {
    this.clearAllPeers();
    for (const id of avatarMap.keys()) {
      if (id !== myId) {
        await this.sendOfferToPeer(id, true);
      }
    }
    this.unlockPlayback();
    showToast('🔄 모든 접속자와 음성 연결을 다시 맺었습니다.');
  }

  async getDiagSummary() {
    if (this.peers.size === 0) {
      return '연결된 상대 없음 (다른 기기가 같은 방에 접속 중인지 확인)';
    }
    const lines = [];
    for (const [peerId, entry] of this.peers.entries()) {
      const name = avatarMap.get(peerId)?.data?.name || peerId.slice(0, 6);
      let sentKb = 0;
      let recvKb = 0;
      try {
        const stats = await entry.pc.getStats();
        stats.forEach((r) => {
          if (r.type === 'outbound-rtp' && r.kind === 'audio') sentKb = Math.round((r.bytesSent || 0) / 1024);
          if (r.type === 'inbound-rtp' && r.kind === 'audio') recvKb = Math.round((r.bytesReceived || 0) / 1024);
        });
      } catch (_) {}
      const playState = !entry.audioEl
        ? '오디오없음'
        : (entry.audioEl.paused ? '일시정지(차단)' : '재생중');
      lines.push(
        `${name} | ICE:${entry.pc.iceConnectionState} | 신호:${entry.pc.signalingState} | ${playState} | 송신:${sentKb}KB / 수신:${recvKb}KB`
      );
    }
    return lines.join('\n');
  }

  removePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try { entry.pc.close(); } catch (_) {}
    if (entry.audioEl) {
      entry.audioEl.srcObject = null;
      entry.audioEl.remove();
    }
    this.peers.delete(peerId);
  }

  clearAllPeers() {
    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }
  }

  updateMeterUI() {
    if (!this.micOn || !this.analyser || !this.meterData) {
      micMeterFill.style.width = '0%';
      return;
    }
    this.analyser.getByteTimeDomainData(this.meterData);
    let sumSq = 0;
    for (let i = 0; i < this.meterData.length; i++) {
      const v = (this.meterData[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.meterData.length);
    const pct = Math.min(100, Math.round(rms * 380));
    micMeterFill.style.width = `${pct}%`;
  }
}

const audioEngine = new KongmuAudioEngine();

// 모바일 브라우저 자동재생 잠금 해제 (click + touchend)
['click', 'touchend'].forEach((ev) => {
  window.addEventListener(ev, () => audioEngine.unlockPlayback(), { passive: true });
});

// 설정 모달 안에 실시간 오디오 진단기 + 강제 재생/재연결 버튼 자동 추가
(function mountAudioDiagnostics() {
  const anchor = $('btnLogout')?.parentElement || settingsModal;
  if (!anchor || $('audioDiagBox')) return;

  const box = document.createElement('div');
  box.id = 'audioDiagBox';
  box.style.cssText = 'margin-top:12px; padding:10px; border-radius:10px; background:rgba(15,23,42,0.85); border:1px solid rgba(148,163,184,0.3); font-size:12px; color:#e2e8f0;';
  box.innerHTML = `
    <div style="font-weight:700; color:#fde047; margin-bottom:6px;">🩺 실시간 오디오 연결 진단</div>
    <pre id="audioDiagText" style="margin:0 0 8px 0; white-space:pre-wrap; word-break:break-all; font-family:monospace; font-size:11px; color:#cbd5e1;">확인 중...</pre>
    <div style="display:flex; gap:6px; flex-wrap:wrap;">
      <button id="btnForcePlayAudio" type="button" style="flex:1; padding:7px 10px; border:none; border-radius:8px; background:#0284c7; color:#fff; font-weight:700; cursor:pointer;">🔊 소리 강제 재생</button>
      <button id="btnReconnectAudio" type="button" style="flex:1; padding:7px 10px; border:none; border-radius:8px; background:#d97706; color:#fff; font-weight:700; cursor:pointer;">🔄 오디오 재연결</button>
    </div>
  `;
  anchor.parentElement ? anchor.parentElement.insertBefore(box, anchor) : anchor.appendChild(box);

  $('btnForcePlayAudio').addEventListener('click', () => {
    audioEngine.unlockPlayback();
    showToast('🔊 상대방 오디오 재생을 강제로 다시 시도했습니다.');
  });
  $('btnReconnectAudio').addEventListener('click', () => {
    audioEngine.reconnectAllPeers();
  });

  setInterval(async () => {
    if (!settingsModal || settingsModal.classList.contains('hidden')) return;
    const el = $('audioDiagText');
    if (el) el.textContent = await audioEngine.getDiagSummary();
  }, 1000);
})();

// ================= [Three.js 3D 씬 & 한강 공원 월드 구축] =================
const renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb);
scene.fog = new THREE.FogExp2(0x9bd7f5, 0.0052);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.15, 360);

// 조명
const hemiLight = new THREE.HemisphereLight(0xdff4ff, 0x5c8a47, 0.9);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff6e0, 1.45);
sunLight.position.set(28, 42, 24);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 2048;
sunLight.shadow.mapSize.height = 2048;
sunLight.shadow.camera.near = 5;
sunLight.shadow.camera.far = 140;
sunLight.shadow.camera.left = -45;
sunLight.shadow.camera.right = 45;
sunLight.shadow.camera.top = 45;
sunLight.shadow.camera.bottom = -45;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

// 무대 감성 스포트라이트 2개
const stageSpotL = new THREE.PointLight(0xffcf77, 1.2, 18);
stageSpotL.position.set(-4.6, 4.4, -12.6);
scene.add(stageSpotL);

const stageSpotR = new THREE.PointLight(0x7dd3fc, 1.0, 18);
stageSpotR.position.set(4.6, 4.4, -12.6);
scene.add(stageSpotR);

// 가로등 불빛 & 야경용 포인트라이트 모음
const nightLights = [];
const nightEmissiveMats = [];

// 3D 무대 전광판 동적 캔버스 텍스처
const boardCanvas = document.createElement('canvas');
boardCanvas.width = 1024;
boardCanvas.height = 256;
const boardCtx = boardCanvas.getContext('2d');
const boardTexture = new THREE.CanvasTexture(boardCanvas);
boardTexture.colorSpace = THREE.SRGBColorSpace;

function redraw3DStageBoard() {
  boardCtx.fillStyle = '#0f172a';
  boardCtx.fillRect(0, 0, 1024, 256);

  // 따뜻한 네온 테두리
  boardCtx.strokeStyle = '#f59e0b';
  boardCtx.lineWidth = 10;
  boardCtx.strokeRect(10, 10, 1004, 236);

  boardCtx.fillStyle = '#fef08a';
  boardCtx.font = 'bold 54px Pretendard, sans-serif';
  boardCtx.textAlign = 'center';
  boardCtx.textBaseline = 'middle';
  boardCtx.fillText(stageBoard.title || '🎸 콩나물무침 한강 오픈마이크', 512, 98, 940);

  boardCtx.fillStyle = '#e2e8f0';
  boardCtx.font = '600 32px Pretendard, sans-serif';
  boardCtx.fillText(stageBoard.subtitle || '', 512, 178, 940);

  boardTexture.needsUpdate = true;

  stageBannerTitle.textContent = stageBoard.title;
  stageBannerSub.textContent = stageBoard.subtitle;
}

let hanRiverWaterMesh = null;
let sunDiscMesh = null;
const cloudGroup = new THREE.Group();

function buildHanRiverWorld() {
  // 1) 한강 잔디밭 지면
  const lawnGeo = new THREE.PlaneGeometry(160, 72);
  const lawnMat = new THREE.MeshStandardMaterial({ color: 0x57ad5a, roughness: 0.92 });
  const lawn = new THREE.Mesh(lawnGeo, lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.set(0, 0, 20);
  lawn.receiveShadow = true;
  scene.add(lawn);

  // 2) 강변 산책로 & 제방 (z = -16 ~ -12.5)
  const walkGeo = new THREE.BoxGeometry(160, 0.14, 4.4);
  const walkMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.85 });
  const walkway = new THREE.Mesh(walkGeo, walkMat);
  walkway.position.set(0, 0.05, -14.2);
  walkway.receiveShadow = true;
  scene.add(walkway);

  // 제방 석축 벽면
  const wallGeo = new THREE.BoxGeometry(160, 2.4, 0.8);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.9 });
  const riverWall = new THREE.Mesh(wallGeo, wallMat);
  riverWall.position.set(0, -1.1, -16.4);
  scene.add(riverWall);

  // 강변 안전 펜스 기둥 & 난간
  const postMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.4, roughness: 0.5 });
  const railGeo = new THREE.BoxGeometry(110, 0.07, 0.07);
  const topRail = new THREE.Mesh(railGeo, postMat);
  topRail.position.set(0, 0.95, -16.1);
  scene.add(topRail);
  const midRail = new THREE.Mesh(railGeo, postMat);
  midRail.position.set(0, 0.52, -16.1);
  scene.add(midRail);

  for (let x = -52; x <= 52; x += 4) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 6), postMat);
    post.position.set(x, 0.5, -16.1);
    scene.add(post);
  }

  // 3) 반짝이는 한강 물결 (z = -16.5 ~ -135)
  const waterGeo = new THREE.PlaneGeometry(260, 120, 48, 24);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2589c7,
    roughness: 0.16,
    metalness: 0.35,
    flatShading: true
  });
  hanRiverWaterMesh = new THREE.Mesh(waterGeo, waterMat);
  hanRiverWaterMesh.rotation.x = -Math.PI / 2;
  hanRiverWaterMesh.position.set(0, -1.0, -76);
  scene.add(hanRiverWaterMesh);

  // 4) 강 건너 한강 대교 & 서울 스카이라인 실루엣
  const bridgeGroup = new THREE.Group();
  const bridgeDeckMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.7 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(240, 1.4, 5), bridgeDeckMat);
  deck.position.set(0, 5.2, -92);
  bridgeGroup.add(deck);

  // 다리 교각 & 아치
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.8 });
  const bridgeLightMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.25
  });
  nightEmissiveMats.push(bridgeLightMat);

  for (let x = -96; x <= 96; x += 24) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(2.2, 8, 5.4), pierMat);
    pier.position.set(x, 1.5, -92);
    bridgeGroup.add(pier);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), bridgeLightMat);
    lamp.position.set(x, 7.6, -90);
    bridgeGroup.add(lamp);
  }

  // 중앙 한강 대교 아치 2개
  const archMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.3, roughness: 0.4 });
  [-18, 18].forEach((ax) => {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(13, 0.55, 8, 24, Math.PI), archMat);
    arch.position.set(ax, 5.5, -92);
    bridgeGroup.add(arch);
  });
  scene.add(bridgeGroup);

  // 강 건너 서울 스카이라인 (건물 + 남산타워 + 롯데타워 실루엣)
  const skylineGroup = new THREE.Group();
  const farLand = new THREE.Mesh(
    new THREE.BoxGeometry(280, 4, 30),
    new THREE.MeshStandardMaterial({ color: 0x4b7756, roughness: 0.95 })
  );
  farLand.position.set(0, 0.2, -138);
  skylineGroup.add(farLand);

  const bldgMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.8 });
  const winMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, emissive: 0xfde68a, emissiveIntensity: 0.05 });
  nightEmissiveMats.push(winMat);

  for (let i = -14; i <= 14; i++) {
    const bw = 4 + (Math.abs(i * 7) % 5);
    const bh = 10 + (Math.abs(i * 13) % 24);
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 6), i % 2 === 0 ? bldgMat : winMat);
    b.position.set(i * 8.5, bh / 2, -142 - (Math.abs(i) % 3) * 4);
    skylineGroup.add(b);
  }

  // 우측 롯데월드타워 느낌의 뾰족한 초고층 랜드마크
  const lotte = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 4.4, 62, 6),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.4, roughness: 0.35 })
  );
  lotte.position.set(58, 31, -144);
  skylineGroup.add(lotte);

  // 좌측 남산 & N서울타워 실루엣
  const namsan = new THREE.Mesh(
    new THREE.ConeGeometry(28, 18, 9),
    new THREE.MeshStandardMaterial({ color: 0x3b6b4c, roughness: 0.95 })
  );
  namsan.position.set(-46, 8, -146);
  skylineGroup.add(namsan);

  const towerStem = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 18, 8), bldgMat);
  towerStem.position.set(-46, 23, -146);
  skylineGroup.add(towerStem);

  const towerObs = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.0, 3.2, 10), winMat);
  towerObs.position.set(-46, 30, -146);
  skylineGroup.add(towerObs);

  const towerSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.35, 9, 6), bldgMat);
  towerSpire.position.set(-46, 35.5, -146);
  skylineGroup.add(towerSpire);
  scene.add(skylineGroup);

  // 5) 중앙 한강 버스킹 무대 (중심 X=0, Z=-9.5)
  const stageGroup = new THREE.Group();
  stageGroup.position.set(stageZone.cx, 0, stageZone.cz);

  const deckMesh = new THREE.Mesh(
    new THREE.BoxGeometry(stageZone.halfW * 2, 0.34, stageZone.halfD * 2),
    new THREE.MeshStandardMaterial({ color: 0x9a6b43, roughness: 0.8 })
  );
  deckMesh.position.y = 0.17;
  deckMesh.receiveShadow = true;
  deckMesh.castShadow = true;
  stageGroup.add(deckMesh);

  // 무대 앞 계단
  const stepMesh = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 0.17, 0.9),
    new THREE.MeshStandardMaterial({ color: 0x7c5231, roughness: 0.85 })
  );
  stepMesh.position.set(0, 0.085, stageZone.halfD + 0.45);
  stepMesh.receiveShadow = true;
  stageGroup.add(stepMesh);

  // 따뜻한 버스킹 러그
  const rug = new THREE.Mesh(
    new THREE.BoxGeometry(6.8, 0.03, 4.2),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.95 })
  );
  rug.position.set(0, 0.355, 0.3);
  rug.receiveShadow = true;
  stageGroup.add(rug);

  // 무대 뒤 3D 전광판
  const boardFrame = new THREE.Mesh(
    new THREE.BoxGeometry(6.6, 1.85, 0.25),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
  );
  boardFrame.position.set(0, 2.75, -stageZone.halfD + 0.3);
  boardFrame.castShadow = true;
  stageGroup.add(boardFrame);

  const boardScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(6.3, 1.58),
    new THREE.MeshBasicMaterial({ map: boardTexture })
  );
  boardScreen.position.set(0, 2.75, -stageZone.halfD + 0.44);
  stageGroup.add(boardScreen);

  // 무대 양옆 조명 기둥 & 스피커 앰프
  const ampMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
  const grillMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });
  [-4.4, 4.4].forEach((sx) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.4, 8), postMat);
    pole.position.set(sx, 2.2, -stageZone.halfD + 0.4);
    pole.castShadow = true;
    stageGroup.add(pole);

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xf59e0b, emissiveIntensity: 0.8 })
    );
    bulb.position.set(sx, 4.35, -stageZone.halfD + 0.55);
    stageGroup.add(bulb);

    const amp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.25, 0.85), ampMat);
    amp.position.set(sx * 0.85, 0.96, -1.5);
    amp.castShadow = true;
    stageGroup.add(amp);

    const grill = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.95, 0.06), grillMat);
    grill.position.set(sx * 0.85, 0.96, -1.06);
    stageGroup.add(grill);
  });

  // 무대 위 버스킹 스툴 & 마이크 스탠드
  const stoolSeat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.3, 0.08, 12),
    new THREE.MeshStandardMaterial({ color: 0x451a03 })
  );
  stoolSeat.position.set(0, 0.92, -0.4);
  stageGroup.add(stoolSeat);
  const stoolLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.58, 8), postMat);
  stoolLeg.position.set(0, 0.62, -0.4);
  stageGroup.add(stoolLeg);

  const micStand = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 1.35, 6), postMat);
  micStand.position.set(0.35, 1.02, 0.4);
  stageGroup.add(micStand);

  scene.add(stageGroup);

  // 6) 잔디밭 피크닉 돗자리 구역 (청취자 & 수다 존)
  const matConfigs = [
    { x: -6.5, z: 1.5, w: 4.2, d: 3.4, rot: 0.08, color: 0xfef3c7, border: 0xf59e0b },
    { x: 0,    z: 3.2, w: 4.8, d: 3.6, rot: -0.04, color: 0xe0f2fe, border: 0x38bdf8 },
    { x: 6.8,  z: 1.8, w: 4.2, d: 3.4, rot: -0.1, color: 0xfce7f3, border: 0xf472b6 },
    { x: -9.5, z: 8.5, w: 4.4, d: 3.6, rot: 0.14, color: 0xdcfce7, border: 0x10b981 },
    { x: 9.2,  z: 8.8, w: 4.4, d: 3.6, rot: -0.12, color: 0xede9fe, border: 0x8b5cf6 }
  ];
  matConfigs.forEach((mc) => {
    const g = new THREE.Group();
    g.position.set(mc.x, 0.025, mc.z);
    g.rotation.y = mc.rot;

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(mc.w, 0.04, mc.d),
      new THREE.MeshStandardMaterial({ color: mc.border, roughness: 0.9 })
    );
    base.receiveShadow = true;
    g.add(base);

    const inner = new THREE.Mesh(
      new THREE.BoxGeometry(mc.w - 0.35, 0.05, mc.d - 0.35),
      new THREE.MeshStandardMaterial({ color: mc.color, roughness: 0.9 })
    );
    inner.receiveShadow = true;
    g.add(inner);

    // 돗자리 위 소소한 소품 (음료 컵 2개)
    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.075, 0.24, 8),
      new THREE.MeshStandardMaterial({ color: 0xffffff })
    );
    cup.position.set(mc.w * 0.3, 0.14, -mc.d * 0.25);
    g.add(cup);

    scene.add(g);
  });

  // 7) 공원 벤치 & 가로등 & 로우폴리 나무
  function addTree(tx, tz, scale = 1.0) {
    const t = new THREE.Group();
    t.position.set(tx, 0, tz);
    t.scale.setScalar(scale);

    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.36, 2.2, 7),
      new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.95 })
    );
    trunk.position.y = 1.1;
    trunk.castShadow = true;
    t.add(trunk);

    const leafMat1 = new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.85, flatShading: true });
    const leafMat2 = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.85, flatShading: true });

    const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45, 0), leafMat1);
    c1.position.set(0, 2.9, 0);
    c1.castShadow = true;
    t.add(c1);

    const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 0), leafMat2);
    c2.position.set(0.6, 3.6, 0.3);
    c2.castShadow = true;
    t.add(c2);

    scene.add(t);
  }

  const treePositions = [
    [-22, -10, 1.2], [-17, -6, 0.95], [-25, 2, 1.3], [-19, 10, 1.1], [-14, 18, 1.25],
    [-4, 20, 1.05], [6, 21, 1.2], [16, 17, 1.1], [22, 8, 1.3], [18, -5, 1.0], [24, -10, 1.15]
  ];
  treePositions.forEach(([tx, tz, sc]) => addTree(tx, tz, sc));

  function addBench(bx, bz, rotY = 0) {
    const b = new THREE.Group();
    b.position.set(bx, 0, bz);
    b.rotation.y = rotY;
    const wood = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.85 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 0.72), wood);
    seat.position.y = 0.52;
    seat.castShadow = true;
    b.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.55, 0.12), wood);
    back.position.set(0, 0.9, -0.3);
    back.rotation.x = -0.15;
    back.castShadow = true;
    b.add(back);
    [-0.95, 0.95].forEach((lx) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.6), postMat);
      leg.position.set(lx, 0.26, 0);
      b.add(leg);
    });
    scene.add(b);
  }
  addBench(-12, -12.6, 0);
  addBench(12, -12.6, 0);
  addBench(-15, 4, 0.7);
  addBench(15, 4, -0.7);

  function addStreetLamp(lx, lz) {
    const l = new THREE.Group();
    l.position.set(lx, 0, lz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.8, 8), postMat);
    pole.position.y = 2.4;
    pole.castShadow = true;
    l.add(pole);

    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xfbbf24,
      emissiveIntensity: 0.15
    });
    nightEmissiveMats.push(bulbMat);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), bulbMat);
    bulb.position.y = 4.9;
    l.add(bulb);

    const pt = new THREE.PointLight(0xffd27d, 0, 15);
    pt.position.set(0, 4.7, 0);
    l.add(pt);
    nightLights.push(pt);
    scene.add(l);
  }
  [-18, -8, 8, 18].forEach((lx) => addStreetLamp(lx, -13.2));

  // 8) 둥실둥실 떠다니는 구름 & 태양
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  for (let i = 0; i < 10; i++) {
    const cg = new THREE.Group();
    const parts = 3 + (i % 2);
    for (let j = 0; j < parts; j++) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(2.4 + (j % 2) * 1.1, 0), cloudMat);
      puff.position.set(j * 2.2 - 2.2, (j % 2) * 0.7, (j % 3) * 0.5);
      cg.add(puff);
    }
    cg.position.set(-70 + i * 16, 28 + (i % 3) * 5, -55 - (i % 4) * 18);
    cloudGroup.add(cg);
  }
  scene.add(cloudGroup);

  sunDiscMesh = new THREE.Mesh(
    new THREE.SphereGeometry(5.5, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff5c0 })
  );
  sunDiscMesh.position.set(55, 52, -130);
  scene.add(sunDiscMesh);

  redraw3DStageBoard();
}
buildHanRiverWorld();

function applySkyMood(mood) {
  skyMood = SKY_ORDER.includes(mood) ? mood : 'day';
  btnSkyToggle.textContent = SKY_LABELS[skyMood];
  $('settingSkyMood').value = skyMood;

  if (skyMood === 'day') {
    scene.background.setHex(0x87ceeb);
    scene.fog.color.setHex(0x9bd7f5);
    scene.fog.density = 0.0045;
    hemiLight.color.setHex(0xdff4ff);
    hemiLight.groundColor.setHex(0x5c8a47);
    hemiLight.intensity = 0.92;
    sunLight.color.setHex(0xfff6e0);
    sunLight.intensity = 1.45;
    sunLight.position.set(28, 42, 24);
    sunDiscMesh.material.color.setHex(0xfff5c0);
    sunDiscMesh.position.set(55, 52, -130);
    if (hanRiverWaterMesh) hanRiverWaterMesh.material.color.setHex(0x2589c7);
    nightLights.forEach((l) => { l.intensity = 0; });
    nightEmissiveMats.forEach((m) => { m.emissiveIntensity = 0.15; });
    stageSpotL.intensity = 0.8;
    stageSpotR.intensity = 0.8;
  } else if (skyMood === 'sunset') {
    scene.background.setHex(0xf97316);
    scene.fog.color.setHex(0xfb923c);
    scene.fog.density = 0.0058;
    hemiLight.color.setHex(0xffd6a5);
    hemiLight.groundColor.setHex(0x5c3d2e);
    hemiLight.intensity = 0.78;
    sunLight.color.setHex(0xff9e5e);
    sunLight.intensity = 1.35;
    sunLight.position.set(-36, 14, -42);
    sunDiscMesh.material.color.setHex(0xfde047);
    sunDiscMesh.position.set(-45, 16, -135);
    if (hanRiverWaterMesh) hanRiverWaterMesh.material.color.setHex(0x9a4c3b);
    nightLights.forEach((l) => { l.intensity = 1.4; });
    nightEmissiveMats.forEach((m) => { m.emissiveIntensity = 0.85; });
    stageSpotL.intensity = 2.0;
    stageSpotR.intensity = 1.8;
  } else {
    scene.background.setHex(0x0b1224);
    scene.fog.color.setHex(0x0f172a);
    scene.fog.density = 0.0068;
    hemiLight.color.setHex(0x64748b);
    hemiLight.groundColor.setHex(0x1e293b);
    hemiLight.intensity = 0.42;
    sunLight.color.setHex(0x93c5fd);
    sunLight.intensity = 0.45;
    sunLight.position.set(22, 34, -20);
    sunDiscMesh.material.color.setHex(0xe2e8f0);
    sunDiscMesh.position.set(42, 46, -130);
    if (hanRiverWaterMesh) hanRiverWaterMesh.material.color.setHex(0x0f2744);
    nightLights.forEach((l) => { l.intensity = 2.6; });
    nightEmissiveMats.forEach((m) => { m.emissiveIntensity = 1.35; });
    stageSpotL.intensity = 3.2;
    stageSpotR.intensity = 2.8;
  }
}

// ================= [3D 아바타 & 악기 빌더 (+ GLTFLoader 확장 슬롯)] =================
const gltfLoader = new GLTFLoader();
const gltfCache = new Map();

function loadOptionalGltf(url, onLoaded) {
  if (!url) return;
  if (gltfCache.has(url)) {
    onLoaded(gltfCache.get(url).clone());
    return;
  }
  gltfLoader.load(url, (gltf) => {
    gltfCache.set(url, gltf.scene);
    onLoaded(gltf.scene.clone());
  }, undefined, () => {});
}

function buildInstrumentMesh(instrumentKey) {
  const group = new THREE.Group();
  const meta = INSTRUMENT_META[instrumentKey] || INSTRUMENT_META.acoustic;

  // 추후 .glb 에셋 경로가 등록되면 자동 교체
  const glbUrl = ASSET_MANIFEST.instruments[instrumentKey];
  if (glbUrl) {
    loadOptionalGltf(glbUrl, (sceneObj) => {
      group.clear();
      group.add(sceneObj);
    });
  }

  if (instrumentKey === 'listener') {
    // 청취자: 아기자기한 음료 컵 & 응원봉
    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.08, 0.28, 10),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.3 })
    );
    cup.position.set(0.32, 0.92, 0.28);
    group.add(cup);

    const straw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.16, 6),
      new THREE.MeshStandardMaterial({ color: 0xfef08a })
    );
    straw.position.set(0.32, 1.12, 0.28);
    group.add(straw);
    return group;
  }

  // 기타류 악기 프로시저럴 3D 모델 (바디 + 사운드홀/픽업 + 넥 + 헤드)
  const scale = instrumentKey === 'ukulele' ? 0.68 : (instrumentKey === 'bass' ? 1.14 : 1.0);
  const gWrap = new THREE.Group();
  gWrap.scale.setScalar(scale);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: meta.color,
    roughness: instrumentKey === 'electric' || instrumentKey === 'bass' ? 0.25 : 0.65,
    metalness: instrumentKey === 'electric' || instrumentKey === 'bass' ? 0.2 : 0.05
  });
  const neckMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.7 });

  const lowerBody = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.11, 12), bodyMat);
  lowerBody.rotation.x = Math.PI / 2;
  lowerBody.position.set(-0.08, 0, 0);
  gWrap.add(lowerBody);

  const upperBody = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.11, 12), bodyMat);
  upperBody.rotation.x = Math.PI / 2;
  upperBody.position.set(0.12, 0.03, 0);
  gWrap.add(upperBody);

  if (instrumentKey === 'acoustic' || instrumentKey === 'classical' || instrumentKey === 'ukulele') {
    const hole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.12, 10),
      new THREE.MeshStandardMaterial({ color: 0x1c1917 })
    );
    hole.rotation.x = Math.PI / 2;
    hole.position.set(0.04, 0.02, 0.005);
    gWrap.add(hole);
  } else {
    const pickup = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.14, 0.13),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.6 })
    );
    pickup.position.set(0.02, 0.02, 0.01);
    gWrap.add(pickup);
  }

  const neckLen = instrumentKey === 'bass' ? 0.66 : 0.52;
  const neck = new THREE.Mesh(new THREE.BoxGeometry(neckLen, 0.06, 0.04), neckMat);
  neck.position.set(0.22 + neckLen / 2, 0.04, 0);
  gWrap.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.045), bodyMat);
  head.position.set(0.26 + neckLen, 0.04, 0);
  gWrap.add(head);

  // 아바타 몸통 앞쪽으로 자연스럽게 비스듬히 장착
  gWrap.position.set(0.02, 0.96, 0.3);
  gWrap.rotation.z = 0.34;
  group.add(gWrap);
  return group;
}

function createOrUpdateAvatar(playerData) {
  let entry = avatarMap.get(playerData.id);
  const profile = playerData.profile || myProfile;
  const av = profile.avatar || {};

  if (!entry) {
    const root = new THREE.Group();
    root.position.set(playerData.x || 0, playerData.y || 0, playerData.z || 0);
    root.rotation.y = playerData.rotY || Math.PI;

    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const shirtMat = new THREE.MeshStandardMaterial({ color: av.shirtColor || '#f59e0b', roughness: 0.7 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: av.pantsColor || '#334155', roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: av.skinColor || '#f4cba4', roughness: 0.75 });
    const hairMat = new THREE.MeshStandardMaterial({ color: av.hairColor || '#1e1b18', roughness: 0.85 });

    // 그림자 링
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.45, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    root.add(shadow);

    // 연주모드 빛나는 바닥 오라 링
    const perfRing = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.78, 24),
      new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    perfRing.rotation.x = -Math.PI / 2;
    perfRing.position.y = 0.04;
    perfRing.visible = false;
    root.add(perfRing);

    // 다리 2개
    const legGeo = new THREE.CapsuleGeometry(0.11, 0.36, 4, 8);
    const legL = new THREE.Mesh(legGeo, pantsMat);
    legL.position.set(-0.14, 0.34, 0);
    legL.castShadow = true;
    bodyGroup.add(legL);

    const legR = new THREE.Mesh(legGeo, pantsMat);
    legR.position.set(0.14, 0.34, 0);
    legR.castShadow = true;
    bodyGroup.add(legR);

    // 몸통
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.64, 12), shirtMat);
    torso.position.y = 0.94;
    torso.castShadow = true;
    bodyGroup.add(torso);

    // 팔 2개
    const armGeo = new THREE.CapsuleGeometry(0.085, 0.32, 4, 8);
    const armL = new THREE.Mesh(armGeo, shirtMat);
    armL.position.set(-0.33, 0.96, 0.05);
    armL.castShadow = true;
    bodyGroup.add(armL);

    const armR = new THREE.Mesh(armGeo, shirtMat);
    armR.position.set(0.33, 0.96, 0.05);
    armR.castShadow = true;
    bodyGroup.add(armR);

    // 머리 & 헤어 & 눈
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 14), skinMat);
    head.position.y = 1.54;
    head.castShadow = true;
    bodyGroup.add(head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.285, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.y = 1.58;
    bodyGroup.add(hair);

    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), eyeMat);
    eyeL.position.set(-0.09, 1.55, 0.24);
    bodyGroup.add(eyeL);

    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), eyeMat);
    eyeR.position.set(0.09, 1.55, 0.24);
    bodyGroup.add(eyeR);

    // 악기 슬롯
    const instrumentSlot = new THREE.Group();
    bodyGroup.add(instrumentSlot);

    // 추후 .glb 아바타 에셋이 지정되면 교체
    const avatarGlb = ASSET_MANIFEST.avatars[av.modelKey || 'default'];
    if (avatarGlb) {
      loadOptionalGltf(avatarGlb, (sceneObj) => {
        bodyGroup.clear();
        bodyGroup.add(sceneObj);
        bodyGroup.add(instrumentSlot);
      });
    }

    scene.add(root);

    // DOM 이름표 & 말풍선 생성
    const tagEl = document.createElement('div');
    tagEl.className = 'player-tag';
    const chatBubbleEl = document.createElement('div');
    chatBubbleEl.className = 'player-chat-bubble hidden';
    const namePlateEl = document.createElement('div');
    namePlateEl.className = 'player-nameplate';
    tagEl.appendChild(chatBubbleEl);
    tagEl.appendChild(namePlateEl);
    labelLayer.appendChild(tagEl);

    entry = {
      data: playerData,
      group: root,
      bodyGroup,
      parts: { shirtMat, pantsMat, skinMat, hairMat, legL, legR, armL, armR, perfRing, instrumentSlot },
      labelEl: tagEl,
      chatBubbleEl,
      namePlateEl,
      targetPos: new THREE.Vector3(playerData.x || 0, playerData.y || 0, playerData.z || 0),
      targetRotY: playerData.rotY || Math.PI,
      walkTime: 0,
      lastInstrumentKey: ''
    };
    avatarMap.set(playerData.id, entry);
  } else {
    entry.data = playerData;
  }

  // 색상 · 악기 · 이름표 동기화
  entry.parts.shirtMat.color.set(av.shirtColor || '#f59e0b');
  entry.parts.pantsMat.color.set(av.pantsColor || '#334155');
  entry.parts.skinMat.color.set(av.skinColor || '#f4cba4');
  entry.parts.hairMat.color.set(av.hairColor || '#1e1b18');

  const instKey = profile.instrument || 'acoustic';
  if (entry.lastInstrumentKey !== instKey) {
    entry.lastInstrumentKey = instKey;
    entry.parts.instrumentSlot.clear();
    entry.parts.instrumentSlot.add(buildInstrumentMesh(instKey));
  }

  updateAvatarLabelUI(entry);
  return entry;
}

function updateAvatarLabelUI(entry) {
  if (!entry) return;
  const d = entry.data;
  const inst = INSTRUMENT_META[d.profile?.instrument] || INSTRUMENT_META.acoustic;
  const isPerfActive = Boolean(d.micOn && d.perfMode);

  entry.parts.perfRing.visible = isPerfActive;

  entry.namePlateEl.className = 'player-nameplate';
  if (d.id === myId) entry.namePlateEl.classList.add('is-me');
  if (isPerfActive) entry.namePlateEl.classList.add('is-perf');

  let badgeHtml = '';
  if (isPerfActive) {
    badgeHtml = '<span class="player-badge-mic perf">🎸 연주중</span>';
  } else if (d.micOn) {
    badgeHtml = '<span class="player-badge-mic">🎙️</span>';
  }
  entry.namePlateEl.innerHTML = `<span>${inst.icon}</span><span>${escapeHtml(d.name)}</span>${badgeHtml}`;

  if (d.chatText) {
    entry.chatBubbleEl.textContent = d.chatText;
    entry.chatBubbleEl.classList.remove('hidden');
  } else {
    entry.chatBubbleEl.classList.add('hidden');
  }
}

function removeAvatar(id) {
  const entry = avatarMap.get(id);
  if (!entry) return;
  scene.remove(entry.group);
  entry.labelEl.remove();
  avatarMap.delete(id);
  if (focusTarget === id) {
    focusTarget = null;
    btnFocusStage.classList.remove('active');
    btnFocusStage.textContent = '🎤 무대보기';
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = String(str || '');
  return div.innerHTML;
}

// 3D 위치에 떠다니는 관객 리액션 이모지 생성
function spawnFloatingReaction(playerId, reactType) {
  const entry = avatarMap.get(playerId);
  if (!entry) return;
  const pos = entry.group.position.clone();
  pos.y += 2.35;
  pos.project(camera);
  if (pos.z > 1) return;

  const sx = (pos.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-pos.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = 'floating-reaction';
  el.textContent = REACTION_EMOJI[reactType] || '👏';
  el.style.left = `${sx + (Math.random() - 0.5) * 34}px`;
  el.style.top = `${sy}px`;
  labelLayer.appendChild(el);
  setTimeout(() => el.remove(), 1550);
}

// ================= [HUD & 모달 UI 동기화] =================
function updateOnlineUI() {
  hudOnlineCount.textContent = String(Math.max(1, avatarMap.size));
  if (!onlineModal.classList.contains('hidden')) renderOnlineUserList();
}

function renderOnlineUserList() {
  onlineModalTitle.textContent = `🟢 현재 한강 라운지 접속자 (${avatarMap.size}명)`;
  onlineUserList.innerHTML = '';

  const entries = Array.from(avatarMap.values()).sort((a, b) => {
    const aPerf = (a.data.micOn && a.data.perfMode) ? 1 : 0;
    const bPerf = (b.data.micOn && b.data.perfMode) ? 1 : 0;
    return bPerf - aPerf;
  });

  entries.forEach(({ data }) => {
    const inst = INSTRUMENT_META[data.profile?.instrument] || INSTRUMENT_META.acoustic;
    const isPerf = data.micOn && data.perfMode;
    const row = document.createElement('div');
    row.className = 'user-row';

    const statusTag = isPerf
      ? '<span style="color:#fda4af; font-size:11px;">🎸 연주중</span>'
      : (data.micOn ? '<span style="color:#6ee7b7; font-size:11px;">🎙️ 대화중</span>' : '<span style="color:#64748b; font-size:11px;">🔇</span>');

    row.innerHTML = `
      <div class="user-row-info">
        <div class="user-row-name">
          <span>${inst.icon} ${escapeHtml(data.name)}</span>
          <span style="font-size:11px; color:#7dd3fc;">(${inst.label})</span>
          ${statusTag}
        </div>
        <div class="user-row-sub">${escapeHtml(data.profile?.bio || '한강 라운지에서 함께하는 중')}</div>
      </div>
      <button class="btn-focus-sm">${focusTarget === data.id ? '포커스 해제' : '👀 감상하기'}</button>
    `;

    row.querySelector('.btn-focus-sm').addEventListener('click', () => {
      if (focusTarget === data.id) {
        focusTarget = null;
        btnFocusStage.classList.remove('active');
        btnFocusStage.textContent = '🎤 무대보기';
      } else {
        focusTarget = data.id;
        btnFocusStage.classList.add('active');
        btnFocusStage.textContent = `👀 ${data.name}`;
        showToast(`${data.name} 님을 감상 시점으로 고정했습니다.`);
      }
      onlineModal.classList.add('hidden');
    });

    onlineUserList.appendChild(row);
  });
}

function setCameraMode(nextMode, savePref = false) {
  cameraMode = CAMERA_ORDER.includes(nextMode) ? nextMode : 'third';
  focusTarget = null;
  btnFocusStage.classList.remove('active');
  btnFocusStage.textContent = '🎤 무대보기';
  btnCameraMode.textContent = CAMERA_LABELS[cameraMode];
  $('settingCameraMode').value = cameraMode;

  if (savePref && socket) {
    myProfile.prefs.cameraMode = cameraMode;
    socket.emit('updateProfile', { prefs: { cameraMode } });
  }
}

// ================= [소켓 연결 및 멀티플레이 이벤트] =================
function connectSocket(token, nickname) {
  if (socket) {
    try { socket.disconnect(); } catch (_) {}
  }
  audioEngine.clearAllPeers();
  for (const id of Array.from(avatarMap.keys())) removeAvatar(id);

  myNickname = nickname || '게스트';
  hudNickname.textContent = myNickname;

  socket = io({ auth: { token }, transports: ['websocket', 'polling'] });

  socket.on('connect_error', (err) => {
    authMsg.className = 'auth-msg';
    authMsg.textContent = `접속 실패: ${err.message}`;
    localStorage.removeItem('kongmu_token');
    authModal.classList.remove('hidden');
  });

  socket.on('init', async (data) => {
    authModal.classList.add('hidden');
    myId = data.myId;
    if (data.worldBounds) worldBounds = data.worldBounds;
    if (data.stageZone) stageZone = data.stageZone;
    if (data.stageBoard) {
      stageBoard = data.stageBoard;
      redraw3DStageBoard();
    }

    const list = Object.values(data.players || {});
    list.forEach((p) => createOrUpdateAvatar(p));

    const meEntry = avatarMap.get(myId);
    if (meEntry && meEntry.data.profile) {
      myProfile = meEntry.data.profile;
      const inst = INSTRUMENT_META[myProfile.instrument] || INSTRUMENT_META.acoustic;
      hudInstrumentBadge.textContent = `${inst.icon} ${inst.label}`;
      audioEngine.setMuteOthersInPerf(Boolean(myProfile.prefs?.muteOthersInPerf));
      $('chkMuteOthersInPerf').checked = Boolean(myProfile.prefs?.muteOthersInPerf);
      setCameraMode(myProfile.prefs?.cameraMode || 'third', false);
    }

    updateOnlineUI();
    await audioEngine.refreshMicDevices();

    // 이미 접속해 있는 다른 유저들과 WebRTC 오디오 채널 연결 (입장 즉시 연주 감상 가능)
    for (const p of list) {
      if (p.id !== myId) {
        audioEngine.sendOfferToPeer(p.id);
      }
    }

    appendChat('', '🌊 콩나물무침 한강 3D 라운지에 오신 걸 환영합니다! 하단 MIC ON으로 대화하고, 연주할 때만 [연주모드]를 켜보세요.', true);
  });

  socket.on('playerJoined', (p) => {
    createOrUpdateAvatar(p);
    updateOnlineUI();
    appendChat('', `✨ ${p.name} 님이 한강 라운지에 입장했습니다.`, true);
  });

  socket.on('playerLeft', (sid) => {
    const entry = avatarMap.get(sid);
    const leftName = entry ? entry.data.name : '';
    removeAvatar(sid);
    audioEngine.removePeer(sid);
    updateOnlineUI();
    if (leftName) appendChat('', `👋 ${leftName} 님이 퇴장했습니다.`, true);
  });

  socket.on('playerMoved', (d) => {
    if (d.id === myId) return;
    const entry = avatarMap.get(d.id);
    if (!entry) return;
    entry.targetPos.set(d.x, d.y || 0, d.z);
    entry.targetRotY = d.rotY;
    entry.data.isMoving = d.isMoving;
    entry.data.isSitting = d.isSitting;
    entry.data.onStage = d.onStage;
  });

  socket.on('playerAudioState', (d) => {
    const entry = avatarMap.get(d.id);
    if (!entry) return;
    const wasPerf = entry.data.micOn && entry.data.perfMode;
    entry.data.micOn = d.micOn;
    entry.data.perfMode = d.perfMode;
    updateAvatarLabelUI(entry);
    updateOnlineUI();

    const nowPerf = d.micOn && d.perfMode;
    if (!wasPerf && nowPerf && d.id !== myId) {
      showToast(`🎸 ${entry.data.name} 님이 연주모드를 켰습니다! 귀 기울여 들어보세요.`);
    }
  });

  socket.on('playerProfileUpdated', ({ id, profile }) => {
    const entry = avatarMap.get(id);
    if (!entry) return;
    entry.data.profile = profile;
    createOrUpdateAvatar(entry.data);
    if (id === myId) {
      myProfile = profile;
      const inst = INSTRUMENT_META[profile.instrument] || INSTRUMENT_META.acoustic;
      hudInstrumentBadge.textContent = `${inst.icon} ${inst.label}`;
    }
    updateOnlineUI();
  });

  socket.on('playerChat', ({ id, name, message }) => {
    const entry = avatarMap.get(id);
    if (entry) {
      entry.data.chatText = message;
      updateAvatarLabelUI(entry);
    }
    appendChat(name, message, false);
  });

  socket.on('playerChatClear', ({ id }) => {
    const entry = avatarMap.get(id);
    if (entry) {
      entry.data.chatText = '';
      updateAvatarLabelUI(entry);
    }
  });

  socket.on('playerReaction', ({ id, type }) => {
    spawnFloatingReaction(id, type);
  });

  socket.on('stageBoardUpdated', (board) => {
    stageBoard = board;
    redraw3DStageBoard();
    showToast(`🎤 전광판 업데이트: ${board.title}`);
  });

  // WebRTC 시그널링 수신
  socket.on('webrtc:offer', ({ fromId, sdp }) => audioEngine.handleOffer(fromId, sdp));
  socket.on('webrtc:answer', ({ fromId, sdp }) => audioEngine.handleAnswer(fromId, sdp));
  socket.on('webrtc:ice-candidate', ({ fromId, candidate }) => audioEngine.handleIceCandidate(fromId, candidate));
}

// ================= [인증 UI 이벤트 (로그인 / 회원가입 / 계정 찾기)] =================
function switchAuthTab(tab) {
  ['tabLogin', 'tabRegister', 'tabRecovery'].forEach((id) => $(id).classList.remove('active'));
  loginSection.classList.add('hidden');
  registerSection.classList.add('hidden');
  recoverySection.classList.add('hidden');
  authMsg.textContent = '';
  authMsg.className = 'auth-msg';

  if (tab === 'login') { $('tabLogin').classList.add('active'); loginSection.classList.remove('hidden'); }
  else if (tab === 'register') { $('tabRegister').classList.add('active'); registerSection.classList.remove('hidden'); }
  else { $('tabRecovery').classList.add('active'); recoverySection.classList.remove('hidden'); }
}

$('tabLogin').addEventListener('click', () => switchAuthTab('login'));
$('tabRegister').addEventListener('click', () => switchAuthTab('register'));
$('tabRecovery').addEventListener('click', () => switchAuthTab('recovery'));

$('subTabFindId').addEventListener('click', () => {
  $('subTabFindId').classList.add('active');
  $('subTabResetPw').classList.remove('active');
  $('findIdBox').classList.remove('hidden');
  $('resetPwBox').classList.add('hidden');
  authMsg.textContent = '';
});
$('subTabResetPw').addEventListener('click', () => {
  $('subTabResetPw').classList.add('active');
  $('subTabFindId').classList.remove('active');
  $('resetPwBox').classList.remove('hidden');
  $('findIdBox').classList.add('hidden');
  authMsg.textContent = '';
});

async function submitLogin() {
  const username = $('loginUsername').value.trim();
  const password = $('loginPassword').value.trim();
  if (!username || !password) { authMsg.textContent = '아이디와 비밀번호를 입력해주세요.'; return; }
  authMsg.textContent = '한강 라운지 입장 중...';
  try {
    const res = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    localStorage.setItem('kongmu_token', data.token);
    localStorage.setItem('kongmu_username', username);
    localStorage.setItem('kongmu_nickname', data.user.nickname);
    connectSocket(data.token, data.user.nickname);
  } catch (err) {
    authMsg.className = 'auth-msg';
    authMsg.textContent = err.message;
  }
}

$('btnLoginSubmit').addEventListener('click', submitLogin);
$('loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitLogin(); });

$('btnRegSubmit').addEventListener('click', async () => {
  const username = $('regUsername').value.trim();
  const password = $('regPassword').value.trim();
  const nickname = $('regNickname').value.trim();
  const instrument = $('regInstrument').value;
  const securityQuestion = $('regSecQuestion').value;
  const securityAnswer = $('regSecAnswer').value.trim();
  if (!username || !password || !nickname || !securityAnswer) {
    authMsg.textContent = '모든 항목과 보안 답변을 입력해주세요.';
    return;
  }
  try {
    const res = await fetch('/api/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, nickname, instrument, securityQuestion, securityAnswer })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    switchAuthTab('login');
    $('loginUsername').value = username;
    authMsg.className = 'auth-msg success';
    authMsg.textContent = data.message;
  } catch (err) {
    authMsg.className = 'auth-msg';
    authMsg.textContent = err.message;
  }
});

$('btnFindId').addEventListener('click', async () => {
  const nickname = $('findIdNick').value.trim();
  const securityAnswer = $('findIdAnswer').value.trim();
  if (!nickname || !securityAnswer) { authMsg.textContent = '닉네임과 보안 답변을 입력해주세요.'; return; }
  try {
    const res = await fetch('/api/find-id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname, securityAnswer })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    authMsg.className = 'auth-msg success';
    authMsg.textContent = `찾으신 아이디는 [ ${data.username} ] 입니다!`;
  } catch (err) {
    authMsg.className = 'auth-msg';
    authMsg.textContent = err.message;
  }
});

$('btnResetPw').addEventListener('click', async () => {
  const username = $('resetPwUsername').value.trim();
  const securityAnswer = $('resetPwAnswer').value.trim();
  const newPassword = $('resetPwNew').value.trim();
  if (!username || !securityAnswer || !newPassword) { authMsg.textContent = '모든 항목을 입력해주세요.'; return; }
  try {
    const res = await fetch('/api/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, securityAnswer, newPassword })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    switchAuthTab('login');
    $('loginUsername').value = username;
    authMsg.className = 'auth-msg success';
    authMsg.textContent = data.message;
  } catch (err) {
    authMsg.className = 'auth-msg';
    authMsg.textContent = err.message;
  }
});

// ================= [버튼 · 오디오 · 모달 이벤트 바인딩] =================
btnMicToggle.addEventListener('click', () => audioEngine.setMicOn(!audioEngine.micOn));
btnPerfMode.addEventListener('click', () => audioEngine.setPerfMode(!audioEngine.perfMode));

btnSitToggle.addEventListener('click', () => {
  isMySitting = !isMySitting;
  btnSitToggle.classList.toggle('active', isMySitting);
  btnSitToggle.textContent = isMySitting ? '🧍 일어서기' : '🪑 앉기';
  sendMyPositionNow(false);
});

document.querySelectorAll('.btn-react[data-react]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!socket) return;
    socket.emit('reaction', btn.getAttribute('data-react'));
  });
});

btnCameraMode.addEventListener('click', () => {
  const idx = CAMERA_ORDER.indexOf(cameraMode);
  setCameraMode(CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length], true);
});

btnFocusStage.addEventListener('click', () => {
  if (focusTarget) {
    focusTarget = null;
    btnFocusStage.classList.remove('active');
    btnFocusStage.textContent = '🎤 무대보기';
    showToast('내 아바타 시점으로 돌아왔습니다.');
    return;
  }
  // 현재 연주모드인 유저가 있으면 그 사람에게 포커스, 없으면 무대 전체 비추기
  let perfId = null;
  for (const [id, entry] of avatarMap.entries()) {
    if (id !== myId && entry.data.micOn && entry.data.perfMode) {
      perfId = id;
      break;
    }
  }
  focusTarget = perfId || 'stage';
  btnFocusStage.classList.add('active');
  btnFocusStage.textContent = perfId ? `👀 ${avatarMap.get(perfId).data.name}` : '🎤 무대 감상중';
  showToast(perfId ? `${avatarMap.get(perfId).data.name} 님의 연주를 감상합니다.` : '한강 버스킹 무대 감상 시점으로 전환했습니다.');
});

btnSkyToggle.addEventListener('click', () => {
  const idx = SKY_ORDER.indexOf(skyMood);
  applySkyMood(SKY_ORDER[(idx + 1) % SKY_ORDER.length]);
});

btnOnlineList.addEventListener('click', () => {
  renderOnlineUserList();
  onlineModal.classList.remove('hidden');
});

btnProfile.addEventListener('click', () => {
  $('profInstrument').value = myProfile.instrument || 'acoustic';
  $('profBio').value = myProfile.bio || '';
  $('profShirtColor').value = myProfile.avatar?.shirtColor || '#f59e0b';
  $('profPantsColor').value = myProfile.avatar?.pantsColor || '#334155';
  $('profHairColor').value = myProfile.avatar?.hairColor || '#1e1b18';
  $('profSkinColor').value = myProfile.avatar?.skinColor || '#f4cba4';
  profileModal.classList.remove('hidden');
});

$('btnSaveProfile').addEventListener('click', () => {
  if (!socket) return;
  const payload = {
    instrument: $('profInstrument').value,
    bio: $('profBio').value.trim(),
    avatar: {
      shirtColor: $('profShirtColor').value,
      pantsColor: $('profPantsColor').value,
      hairColor: $('profHairColor').value,
      skinColor: $('profSkinColor').value
    }
  };
  socket.emit('updateProfile', payload, (res) => {
    if (res && res.success) {
      profileModal.classList.add('hidden');
      showToast('✨ 포지션과 아바타가 저장되었습니다!');
    }
  });
});

stageBanner.addEventListener('click', () => {
  $('boardTitleInput').value = stageBoard.title || '';
  $('boardSubInput').value = stageBoard.subtitle || '';
  stageBoardModal.classList.remove('hidden');
});

$('btnSaveBoard').addEventListener('click', () => {
  if (!socket) return;
  const title = $('boardTitleInput').value.trim();
  const subtitle = $('boardSubInput').value.trim();
  if (!title) return showToast('전광판 제목을 입력해주세요.');
  socket.emit('updateStageBoard', { title, subtitle }, (res) => {
    if (res && res.success) {
      stageBoardModal.classList.add('hidden');
    } else {
      showToast(res?.message || '전광판 수정 실패');
    }
  });
});

btnSettings.addEventListener('click', () => {
  audioEngine.refreshMicDevices();
  $('chkMuteOthersInPerf').checked = audioEngine.muteOthersInPerf;
  $('settingCameraMode').value = cameraMode;
  $('settingSkyMood').value = skyMood;
  settingsModal.classList.remove('hidden');
});

$('btnRefreshMics').addEventListener('click', () => audioEngine.refreshMicDevices());
$('micDeviceSelect').addEventListener('change', (e) => audioEngine.changeMicDevice(e.target.value));

$('masterVolumeSlider').addEventListener('input', (e) => {
  const val = Number(e.target.value);
  $('masterVolLabel').textContent = `${val}%`;
  audioEngine.setMasterVolume(val / 100);
});

$('chkMuteOthersInPerf').addEventListener('change', (e) => {
  const checked = e.target.checked;
  audioEngine.setMuteOthersInPerf(checked);
  myProfile.prefs.muteOthersInPerf = checked;
  if (socket) socket.emit('updateProfile', { prefs: { muteOthersInPerf: checked } });
});

$('settingCameraMode').addEventListener('change', (e) => setCameraMode(e.target.value, true));
$('settingSkyMood').addEventListener('change', (e) => applySkyMood(e.target.value));

$('btnLogout').addEventListener('click', () => {
  if (!confirm('로그아웃 하시겠습니까?')) return;
  localStorage.removeItem('kongmu_token');
  localStorage.removeItem('kongmu_username');
  localStorage.removeItem('kongmu_nickname');
  location.reload();
});

$('btnDeleteAccount').addEventListener('click', async () => {
  const username = localStorage.getItem('kongmu_username');
  if (!username) return alert('로그인 정보가 없습니다.');
  if (!confirm('정말로 계정을 영구 삭제하시겠습니까?')) return;
  const password = prompt('본인 확인을 위해 비밀번호를 입력해주세요:');
  if (!password) return;
  try {
    const res = await fetch('/api/user/delete', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      alert(data.message);
      localStorage.removeItem('kongmu_token');
      localStorage.removeItem('kongmu_username');
      localStorage.removeItem('kongmu_nickname');
      location.reload();
    } else {
      alert(data.message || '삭제 실패');
    }
  } catch (_) {
    alert('삭제 요청 중 오류가 발생했습니다.');
  }
});

// 채팅 입력
function sendChat() {
  const msg = chatInput.value.trim();
  if (msg && socket) socket.emit('sendChat', msg);
  chatInput.value = '';
  chatInput.blur();
  chatLog.classList.remove('focused');
  wakeChatLog();
}

btnSendChat.addEventListener('click', sendChat);
chatInput.addEventListener('focus', () => {
  chatLog.classList.add('focused');
  wakeChatLog();
});
chatInput.addEventListener('blur', () => {
  chatLog.classList.remove('focused');
  wakeChatLog();
});

// ================= [키보드 · 마우스 시점 회전 · 모바일 조이스틱] =================
window.addEventListener('keydown', (e) => {
  if (!authModal.classList.contains('hidden')) return;

  if (document.activeElement === chatInput) {
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
    else if (e.key === 'Escape') { e.preventDefault(); chatInput.blur(); }
    return;
  }

  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (e.key === 'Escape') { e.preventDefault(); closeAllModals(); }
    return;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    if (!closeAllModals()) btnSettings.click();
    return;
  }

  if (isBlockingModalOpen()) return;

  if (e.key === 'Enter' || e.key === '/') {
    e.preventDefault();
    chatInput.focus();
    return;
  }

  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k in keys) {
    keys[k] = true;
    return;
  }

  if (k === 'v' && !e.repeat) {
    btnCameraMode.click();
  } else if (k === 'f' && !e.repeat) {
    btnSitToggle.click();
  } else if (e.key === ' ' && !e.repeat) {
    e.preventDefault();
    if (socket) socket.emit('reaction', 'clap');
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k in keys) keys[k] = false;
});

window.addEventListener('blur', () => {
  Object.keys(keys).forEach((k) => { keys[k] = false; });
});

// 마우스 드래그 시점 회전 & 휠 줌
let isDraggingCam = false;
let dragLastX = 0;
let dragLastY = 0;

canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
canvasEl.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && (e.button === 0 || e.button === 2)) {
    isDraggingCam = true;
    dragLastX = e.clientX;
    dragLastY = e.clientY;
  }
});
window.addEventListener('pointermove', (e) => {
  if (!isDraggingCam) return;
  const dx = e.clientX - dragLastX;
  const dy = e.clientY - dragLastY;
  dragLastX = e.clientX;
  dragLastY = e.clientY;
  camYaw -= dx * 0.0055;
  camPitch = Math.max(-0.1, Math.min(1.15, camPitch + dy * 0.0045));
});
window.addEventListener('pointerup', () => { isDraggingCam = false; });

canvasEl.addEventListener('wheel', (e) => {
  if (isBlockingModalOpen()) return;
  camDistance = Math.max(3.5, Math.min(20, camDistance + (e.deltaY > 0 ? 0.9 : -0.9)));
}, { passive: true });

// 모바일 1손가락 시점 드래그 & 2손가락 핀치 줌
let camTouchId = null;
let lastTouchX = 0;
let lastTouchY = 0;
let lastPinchDist = 0;

canvasEl.addEventListener('touchstart', (e) => {
  if (e.touches.length === 1 && camTouchId === null) {
    camTouchId = e.touches[0].identifier;
    lastTouchX = e.touches[0].clientX;
    lastTouchY = e.touches[0].clientY;
  } else if (e.touches.length === 2) {
    camTouchId = null;
    lastPinchDist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
  }
}, { passive: true });

canvasEl.addEventListener('touchmove', (e) => {
  if (e.touches.length === 2 && lastPinchDist > 0) {
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    camDistance = Math.max(3.5, Math.min(20, camDistance - (dist - lastPinchDist) * 0.035));
    lastPinchDist = dist;
    return;
  }
  if (e.touches.length === 1 && camTouchId !== null) {
    const t = Array.from(e.touches).find((tt) => tt.identifier === camTouchId);
    if (!t) return;
    const dx = t.clientX - lastTouchX;
    const dy = t.clientY - lastTouchY;
    lastTouchX = t.clientX;
    lastTouchY = t.clientY;
    camYaw -= dx * 0.0065;
    camPitch = Math.max(-0.1, Math.min(1.15, camPitch + dy * 0.005));
  }
}, { passive: true });

canvasEl.addEventListener('touchend', (e) => {
  for (const t of Array.from(e.changedTouches)) {
    if (t.identifier === camTouchId) camTouchId = null;
  }
  if (e.touches.length < 2) lastPinchDist = 0;
});

// 모바일 가상 조이스틱
(function initMobileJoystick() {
  const wrap = $('mobileJoystickWrap');
  const stick = $('joyStick');
  if (!wrap || !stick) return;

  let touchId = null;
  let originX = 0;
  let originY = 0;
  const maxR = 36;

  function update(cx, cy) {
    const dx = cx - originX;
    const dy = cy - originY;
    const d = Math.hypot(dx, dy);
    const cl = Math.min(maxR, d);
    const a = Math.atan2(dy, dx);
    const ox = Math.cos(a) * cl;
    const oy = Math.sin(a) * cl;
    stick.style.transform = `translate(${ox}px, ${oy}px)`;
    if (d > 7) {
      joyVec.x = ox / maxR;
      joyVec.y = oy / maxR;
      joyVec.active = true;
    } else {
      joyVec.x = 0;
      joyVec.y = 0;
      joyVec.active = false;
    }
  }

  function reset() {
    touchId = null;
    joyVec.x = 0;
    joyVec.y = 0;
    joyVec.active = false;
    stick.style.transform = 'translate(0px, 0px)';
  }

  wrap.addEventListener('touchstart', (e) => {
    if (touchId !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    e.preventDefault();
    touchId = t.identifier;
    const rect = wrap.getBoundingClientRect();
    originX = rect.left + rect.width / 2;
    originY = rect.top + rect.height / 2;
    update(t.clientX, t.clientY);
  }, { passive: false });

  wrap.addEventListener('touchmove', (e) => {
    if (touchId === null) return;
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === touchId) {
        e.preventDefault();
        update(t.clientX, t.clientY);
        break;
      }
    }
  }, { passive: false });

  wrap.addEventListener('touchend', (e) => {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === touchId) { reset(); break; }
    }
  });
  wrap.addEventListener('touchcancel', reset);
})();

// ================= [이동 · 3D 애니메이션 · 카메라 · 이름표 투영 루프] =================
function getGroundHeight(x, z) {
  const onStage =
    Math.abs(x - stageZone.cx) <= stageZone.halfW &&
    Math.abs(z - stageZone.cz) <= stageZone.halfD;
  return onStage ? 0.34 : 0;
}

function sendMyPositionNow(isMoving) {
  const me = avatarMap.get(myId);
  if (!me || !socket) return;
  socket.emit('move', {
    x: me.group.position.x,
    y: me.group.position.y,
    z: me.group.position.z,
    rotY: me.group.rotation.y,
    isMoving,
    isSitting: isMySitting
  });
}

function animateAvatarPose(entry, dt, elapsed) {
  const { legL, legR, armL, armR, perfRing } = entry.parts;
  const isMoving = Boolean(entry.data.isMoving);
  const isSitting = Boolean(entry.data.isSitting);
  const isPerf = Boolean(entry.data.micOn && entry.data.perfMode);

  if (isSitting) {
    entry.bodyGroup.position.y = -0.34;
    legL.rotation.x = -Math.PI / 2.2;
    legR.rotation.x = -Math.PI / 2.2;
    legL.position.z = 0.18;
    legR.position.z = 0.18;
  } else {
    entry.bodyGroup.position.y = isMoving ? Math.abs(Math.sin(entry.walkTime)) * 0.07 : 0;
    legL.position.z = 0;
    legR.position.z = 0;
    if (isMoving) {
      entry.walkTime += dt * 11;
      const swing = Math.sin(entry.walkTime) * 0.55;
      legL.rotation.x = swing;
      legR.rotation.x = -swing;
    } else {
      legL.rotation.x *= 0.82;
      legR.rotation.x *= 0.82;
    }
  }

  // 연주모드일 때 오른손 스트러밍/핑거스타일 모션 + 오라 펄스
  if (isPerf && entry.data.profile?.instrument !== 'listener') {
    armL.rotation.x = -0.75;
    armR.rotation.x = -0.75 + Math.sin(elapsed * 11) * 0.25;
    perfRing.scale.setScalar(1 + Math.sin(elapsed * 5) * 0.08);
  } else if (isMoving && !isSitting) {
    const swing = Math.sin(entry.walkTime) * 0.45;
    armL.rotation.x = -swing;
    armR.rotation.x = swing;
  } else {
    armL.rotation.x *= 0.85;
    armR.rotation.x *= 0.85;
  }
}

function updateCamera(dt) {
  const me = avatarMap.get(myId);

  // 1) 무대 / 특정 연주자 감상 시점
  if (focusTarget === 'stage') {
    const goalPos = new THREE.Vector3(stageZone.cx, 3.8, stageZone.cz + 11.2);
    camera.position.lerp(goalPos, Math.min(1, dt * 6));
    camera.lookAt(stageZone.cx, 1.5, stageZone.cz - 0.5);
    return;
  }
  if (focusTarget && avatarMap.has(focusTarget)) {
    const target = avatarMap.get(focusTarget).group.position;
    const goalPos = new THREE.Vector3(target.x + Math.sin(camYaw) * 5.2, target.y + 2.4, target.z + Math.cos(camYaw) * 5.2);
    camera.position.lerp(goalPos, Math.min(1, dt * 7));
    camera.lookAt(target.x, target.y + 1.35, target.z);
    return;
  }

  // 로그인 전 배경 회전 풍경
  if (!me) {
    const t = performance.now() * 0.00018;
    camera.position.set(Math.sin(t) * 18, 7.5, Math.cos(t) * 12 + 4);
    camera.lookAt(0, 1.4, -10);
    return;
  }

  const p = me.group.position;
  me.bodyGroup.visible = (cameraMode !== 'first');

  if (cameraMode === 'first') {
    const eyeY = p.y + (isMySitting ? 1.18 : 1.56);
    camera.position.set(p.x, eyeY, p.z);
    const lookX = p.x - Math.sin(camYaw) * Math.cos(camPitch) * 6;
    const lookY = eyeY - Math.sin(camPitch) * 6;
    const lookZ = p.z - Math.cos(camYaw) * Math.cos(camPitch) * 6;
    camera.lookAt(lookX, lookY, lookZ);
  } else if (cameraMode === 'quarter') {
    const qPos = new THREE.Vector3(p.x, p.y + 15.5, p.z + 13.5);
    camera.position.lerp(qPos, Math.min(1, dt * 8));
    camera.lookAt(p.x, p.y + 0.6, p.z - 1.5);
  } else {
    // 3인칭 자유 시점
    const horiz = Math.cos(camPitch) * camDistance;
    const vert = Math.sin(camPitch) * camDistance + 1.8;
    const targetCamPos = new THREE.Vector3(
      p.x + Math.sin(camYaw) * horiz,
      Math.max(0.7, p.y + vert),
      p.z + Math.cos(camYaw) * horiz
    );
    camera.position.lerp(targetCamPos, Math.min(1, dt * 11));
    camera.lookAt(p.x, p.y + 1.3, p.z);
  }
}

const projVec = new THREE.Vector3();
function update2DOverlayLabels() {
  const w = window.innerWidth;
  const h = window.innerHeight;

  avatarMap.forEach((entry, id) => {
    if (id === myId && cameraMode === 'first' && !focusTarget) {
      entry.labelEl.style.display = 'none';
      return;
    }
    projVec.copy(entry.group.position);
    projVec.y += entry.data.isSitting ? 1.82 : 2.15;
    projVec.project(camera);

    if (projVec.z > 1 || projVec.z < -1) {
      entry.labelEl.style.display = 'none';
      return;
    }

    const sx = (projVec.x * 0.5 + 0.5) * w;
    const sy = (-projVec.y * 0.5 + 0.5) * h;
    entry.labelEl.style.display = 'flex';
    entry.labelEl.style.left = `${sx}px`;
    entry.labelEl.style.top = `${sy}px`;
  });
}

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;
  const now = performance.now();

  // 1) 한강 물결 & 구름 잔잔한 애니메이션
  if (hanRiverWaterMesh) {
    hanRiverWaterMesh.position.y = -1.0 + Math.sin(elapsed * 1.4) * 0.08;
  }
  cloudGroup.children.forEach((c, idx) => {
    c.position.x += dt * (0.45 + (idx % 3) * 0.15);
    if (c.position.x > 95) c.position.x = -95;
  });

  // 2) 내 아바타 이동 처리
  const me = avatarMap.get(myId);
  if (me && socket && !isBlockingModalOpen()) {
    let inX = 0;
    let inZ = 0;
    if (keys.w || keys.ArrowUp) inZ -= 1;
    if (keys.s || keys.ArrowDown) inZ += 1;
    if (keys.a || keys.ArrowLeft) inX -= 1;
    if (keys.d || keys.ArrowRight) inX += 1;

    if (inX === 0 && inZ === 0 && joyVec.active) {
      inX = joyVec.x;
      inZ = joyVec.y;
    }

    const mag = Math.hypot(inX, inZ);
    if (mag > 0.05) {
      if (isMySitting) {
        isMySitting = false;
        btnSitToggle.classList.remove('active');
        btnSitToggle.textContent = '🪑 앉기';
      }

      const nx = inX / mag;
      const nz = inZ / mag;

      // 쿼터뷰는 화면 고정 기준, 3인칭/1인칭은 현재 카메라 각도 기준으로 이동
      const moveYaw = cameraMode === 'quarter' ? 0 : camYaw;
      const sinY = Math.sin(moveYaw);
      const cosY = Math.cos(moveYaw);
      const worldDx = nx * cosY + nz * sinY;
      const worldDz = -nx * sinY + nz * cosY;

      const speed = 5.4;
      const nextX = Math.max(worldBounds.minX, Math.min(worldBounds.maxX, me.group.position.x + worldDx * speed * dt));
      const nextZ = Math.max(worldBounds.minZ, Math.min(worldBounds.maxZ, me.group.position.z + worldDz * speed * dt));
      const nextY = getGroundHeight(nextX, nextZ);

      me.group.position.set(nextX, nextY, nextZ);
      me.group.rotation.y = Math.atan2(worldDx, worldDz);
      me.data.isMoving = true;
      me.data.isSitting = false;
      wasMovingLastFrame = true;

      if (now - lastMoveSentAt > 65) {
        lastMoveSentAt = now;
        sendMyPositionNow(true);
      }
    } else if (wasMovingLastFrame) {
      wasMovingLastFrame = false;
      me.data.isMoving = false;
      sendMyPositionNow(false);
    } else {
      me.data.isSitting = isMySitting;
    }
  }

  // 3) 타 플레이어 보간 & 전 아바타 모션
  const lerpAlpha = Math.min(1, dt * 10);
  avatarMap.forEach((entry, id) => {
    if (id !== myId) {
      entry.group.position.lerp(entry.targetPos, lerpAlpha);
      let diff = entry.targetRotY - entry.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      entry.group.rotation.y += diff * lerpAlpha;
    }
    animateAvatarPose(entry, dt, elapsed);
  });

  // 4) 카메라 · 오디오 미터 · 렌더링 · 이름표 동기화
  updateCamera(dt);
  audioEngine.updateMeterUI();
  renderer.render(scene, camera);
  update2DOverlayLabels();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 자동 로그인 복구
(function tryAutoLogin() {
  const savedToken = localStorage.getItem('kongmu_token');
  const savedNick = localStorage.getItem('kongmu_nickname');
  if (savedToken && savedNick) {
    connectSocket(savedToken, savedNick);
  }
})();

applySkyMood('day');
animate();