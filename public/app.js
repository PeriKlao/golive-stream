/**
 * GoLive Screen & Audio Stream
 * WebRTC P2P (60 FPS, Áudio Estéreo, Zero Delay, Sem Login, Salas com Senha)
 */

let ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ],
  iceCandidatePoolSize: 4
};

function targetBitrate() {
  const resolution = appState.settings.resolution || 1080;
  const fps = appState.settings.fps || 30;
  // Tela compartilhada contém texto e detalhes finos: precisa de mais bitrate
  // que uma webcam. O limite continua moderado para evitar bufferbloat.
  const base = resolution >= 1440 ? 9_000_000 : resolution >= 1080 ? 5_500_000 : 2_500_000;
  return Math.round(base * (fps >= 60 ? 1.45 : 1));
}

// ==========================================
// OTIMIZAÇÕES WEBRTC ZERO DELAY & 60 FPS
// ==========================================
function prioritizeH264(peer) {
  if (!window.RTCRtpSender || !RTCRtpSender.getCapabilities) return;
  try {
    const capabilities = RTCRtpSender.getCapabilities('video');
    if (!capabilities || !capabilities.codecs) return;

    // Prioriza H.264 para ativar aceleração por hardware GPU (NVENC) com < 2ms de encoding
    const h264Codecs = capabilities.codecs.filter(c => c.mimeType.toLowerCase() === 'video/h264');
    const otherCodecs = capabilities.codecs.filter(c => c.mimeType.toLowerCase() !== 'video/h264');

    if (h264Codecs.length > 0) {
      const sortedCodecs = [...h264Codecs, ...otherCodecs];
      peer.getTransceivers().forEach(transceiver => {
        if (transceiver.setCodecPreferences) {
          try {
            transceiver.setCodecPreferences(sortedCodecs);
          } catch (e) {}
        }
      });
    }
  } catch (err) {}
}

async function optimizeVideoSender(peer) {
  try {
    const senders = peer.getSenders();
    const videoSender = senders.find(s => s.track && s.track.kind === 'video');
    if (!videoSender) return;

    const params = videoSender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    // Preserva a nitidez da tela; em oscilação de rede reduz FPS antes da resolução.
    params.degradationPreference = 'maintain-resolution';
    // Bitrate ideal para 60 FPS sem engasgos de upload
    params.encodings[0].maxBitrate = targetBitrate();
    params.encodings[0].maxFramerate = appState.settings.fps || 60;
    params.encodings[0].networkPriority = 'high';

    await videoSender.setParameters(params);
  } catch (e) {}
}

function optimizeReceivers(peer) {
  // O buffer adaptativo nativo absorve oscilações da internet. Forçar zero
  // causava congelamentos e áudio picotando em conexões reais.
}

async function optimizeAudioSenders(peer) {
  for (const sender of peer.getSenders().filter(item => item.track && item.track.kind === 'audio')) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      params.encodings[0].maxBitrate = 192000;
      await sender.setParameters(params);
    } catch (error) {
      console.debug('Ajuste de áudio não suportado:', error);
    }
  }
}

function tuneSdpForZeroLatency(sdp) {
  // Não altera mais o SDP: inserir b=AS fora de ordem e x-google-* em todas as
  // linhas fmtp (Opus, RTX, RED) quebrava o controle de banda e travava a imagem.
  // O limite de bitrate agora é aplicado só via RTCRtpSender.setParameters().
  return sdp;
}

// ==========================================
// EFEITOS SONOROS NATIVOS (WEB AUDIO API)
// ==========================================
let audioContextInstance = null;

function getSoundAudioContext() {
  if (!audioContextInstance) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      audioContextInstance = new AudioCtx();
    }
  }
  if (audioContextInstance && audioContextInstance.state === 'suspended') {
    audioContextInstance.resume().catch(() => {});
  }
  return audioContextInstance;
}

function playSound(type) {
  try {
    const ctx = getSoundAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (type === 'room-joined') {
      // Som ao criar ou entrar na sala (Acorde duplo ascendente límpido C5 -> G5)
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = 'sine';
      osc2.type = 'triangle';

      osc1.frequency.setValueAtTime(523.25, now); // C5
      osc1.frequency.exponentialRampToValueAtTime(783.99, now + 0.16); // G5

      osc2.frequency.setValueAtTime(659.25, now + 0.04); // E5
      osc2.frequency.exponentialRampToValueAtTime(1046.50, now + 0.22); // C6

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc2.start(now + 0.04);
      osc1.stop(now + 0.42);
      osc2.stop(now + 0.42);

    } else if (type === 'user-joined') {
      // Som quando alguém entra na sala (Dois beeps harmônicos cristalinos estilo Discord)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now); // A4
      osc.frequency.setValueAtTime(659.25, now + 0.09); // E5

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.02);
      gain.gain.setValueAtTime(0.08, now + 0.08);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.11);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.35);

    } else if (type === 'screen-started') {
      // Som futurista de compartilhamento de tela ativado (Sweep espacial com brilho)
      const osc = ctx.createOscillator();
      const oscSub = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      oscSub.type = 'sine';

      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.18);
      osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.32); // D6

      oscSub.frequency.setValueAtTime(160, now);
      oscSub.frequency.exponentialRampToValueAtTime(440, now + 0.25);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

      osc.connect(gain);
      oscSub.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      oscSub.start(now);
      osc.stop(now + 0.48);
      oscSub.stop(now + 0.48);

    } else if (type === 'user-left') {
      // Som suave quando alguém sai
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(293.66, now + 0.2); // D4

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.25);
    }
  } catch (e) {
    console.warn('Efeito sonoro ignorado:', e);
  }
}

const appState = {
  socket: null,
  currentRoom: null,
  roomTitle: '',
  roomType: 'public',
  roomPin: '',
  roomPassword: '',
  isHost: false,
  isInRoom: false,
  participants: new Map(),

  // Perfil sem login
  user: {
    id: null,
    name: localStorage.getItem('golive_username') || '',
    avatar: 'P'
  },

  // Streams locais
  screenStream: null,
  micStream: null,

  // Estados de controle
  isSharingScreen: false,
  isMicActive: false,
  isDeafened: false,
  isRecording: false,
  mediaRecorder: null,
  recordedChunks: [],

  // Conexões P2P (peerId -> RTCPeerConnection)
  peers: new Map(),
  activeRemoteStream: null,
  activeStreamOwner: null,

  // Tipo de sala selecionado na Home
  selectedRoomType: 'public',

  // Sala aguardando senha no modal
  pendingPasswordRoomId: null,

  // Configurações
  settings: {
    fps: 30,
    resolution: 1080,
    priority: 'maintain-framerate'
  },

  // Modo Jogo Anti-Piscar (Impede que o DirectX do FiveM dispute a GPU com a prévia do navegador)
  gameModeEnabled: true,
  showLocalPreview: false
};

let serverNetworkInfo = null;

async function fetchServerInfo() {
  try {
    const res = await fetch('/api/server-info');
    if (res.ok) {
      serverNetworkInfo = await res.json();
      if (Array.isArray(serverNetworkInfo.iceServers) && serverNetworkInfo.iceServers.length) {
        ICE_SERVERS = { iceServers: serverNetworkInfo.iceServers, iceCandidatePoolSize: 4 };
      }
      console.log('📡 Informações do Servidor:', serverNetworkInfo);
    }
  } catch (e) {
    console.warn('Não foi possível obter dados de rede do servidor:', e);
  }
}

// ==========================================
// INICIALIZAÇÃO
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
  initUserInputs();
  await fetchServerInfo();
  initSocket();
  initEventListeners();
  checkInitialRoute();
});

// ==========================================
// ROTEAMENTO & NAVEGAÇÃO
// ==========================================
function checkInitialRoute() {
  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room');

  if (roomParam && roomParam.trim()) {
    const targetRoom = roomParam.trim();
    const savedName = localStorage.getItem('golive_username');

    if (savedName && savedName.trim()) {
      appState.user.name = savedName.trim();
      joinRoom(targetRoom, 'public');
    } else {
      // Se não tem nome definido, exibe banner direto de convite para a sala!
      showHomeView();
      showInviteBanner(targetRoom);
    }
  } else {
    // Link principal -> FICA NA HOME (PÁGINA INICIAL)
    showHomeView();
  }
}

function showInviteBanner(roomName) {
  const banner = document.getElementById('invite-join-banner');
  const targetNameEl = document.getElementById('invite-room-target-name');
  const standardForm = document.getElementById('standard-create-room-form');
  const inviteUserInput = document.getElementById('invite-user-name');

  if (banner) banner.classList.remove('hidden');
  if (targetNameEl) targetNameEl.textContent = `"${roomName}"`;
  if (standardForm) standardForm.classList.add('hidden');
  if (inviteUserInput) {
    inviteUserInput.focus();
    inviteUserInput.setAttribute('data-target-room', roomName);
  }
}

function showHomeView() {
  appState.isInRoom = false;
  appState.currentRoom = null;

  const homeView = document.getElementById('home-view');
  const roomView = document.getElementById('room-view');
  if (homeView) homeView.classList.remove('hidden');
  if (roomView) roomView.classList.add('hidden');

  // Se não há parâmetro de sala na URL, restaura o formulário padrão de criar sala
  const params = new URLSearchParams(window.location.search);
  if (!params.get('room')) {
    const banner = document.getElementById('invite-join-banner');
    const standardForm = document.getElementById('standard-create-room-form');
    if (banner) banner.classList.add('hidden');
    if (standardForm) standardForm.classList.remove('hidden');
  }

  const roomText = document.getElementById('current-room-text');
  if (roomText) roomText.textContent = 'NENHUMA (VOCÊ ESTÁ NA PÁGINA INICIAL)';

  const btnCopy = document.getElementById('btn-copy-room-link');
  const btnNewTab = document.getElementById('btn-open-tab-direct');

  if (btnCopy) btnCopy.classList.add('hidden');
  if (btnNewTab) btnNewTab.classList.add('hidden');

  const statPart = document.getElementById('stat-participants');
  if (statPart) statPart.textContent = '1';
  const statHint = document.getElementById('stat-participants-hint');
  if (statHint) statHint.textContent = 'Online';
}

function showRoomView() {
  appState.isInRoom = true;

  const homeView = document.getElementById('home-view');
  const roomView = document.getElementById('room-view');
  if (homeView) homeView.classList.add('hidden');
  if (roomView) roomView.classList.remove('hidden');

  const btnCopy = document.getElementById('btn-copy-room-link');
  const btnNewTab = document.getElementById('btn-open-tab-direct');
  const btnLeave = document.getElementById('btn-header-leave');

  if (btnCopy) btnCopy.classList.remove('hidden');
  if (btnNewTab) btnNewTab.classList.remove('hidden');
  if (btnLeave) btnLeave.classList.remove('hidden');

  updateHeaderRoomBar();
}

function goToHome() {
  if (appState.isSharingScreen) {
    stopScreenShare();
  }

  if (appState.micStream) {
    appState.micStream.getTracks().forEach(t => t.stop());
    appState.micStream = null;
    appState.isMicActive = false;
  }

  // Fecha todos os peers WebRTC
  appState.peers.forEach(peer => peer.close());
  appState.peers.clear();

  if (appState.socket && appState.currentRoom) {
    appState.socket.emit('leave-room');
  }

  resetVideoStream();
  appState.participants.clear();

  // Limpa URL para a raiz
  window.history.pushState({}, '', '/');

  showHomeView();
  showToast('Você saiu da sala e voltou ao início.');
}

// ==========================================
// SOCKET.IO & SIGNALING
// ==========================================
function initSocket() {
  if (typeof io === 'undefined') return;

  appState.socket = io({
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000
  });

  const socket = appState.socket;

  socket.on('connect', () => {
    appState.user.id = socket.id;
    console.log('⚡ Conectado ao servidor GoLive:', socket.id);
  });

  // Sala privada requer senha
  socket.on('room-password-required', ({ roomId, roomTitle, hasError }) => {
    appState.pendingPasswordRoomId = roomId;
    openPasswordModal(roomTitle || roomId, hasError);
  });

  socket.on('room-error', ({ message }) => {
    showToast(message || 'Não foi possível entrar na sala.');
    showHomeView();
  });

  // Entrou na sala com sucesso
  socket.on('room-joined', (data) => {
    closePasswordModal();

    appState.currentRoom = data.roomId;
    appState.roomTitle = data.roomTitle || data.roomId;
    appState.roomType = data.roomType;
    appState.roomPin = data.pin;
    appState.isHost = data.isHost;

    showRoomView();

    appState.participants.clear();
    data.participants.forEach(p => {
      appState.participants.set(p.id, p);
      if (p.id !== socket.id) {
        // Registra a conexão para os outros membros da sala
        getOrCreatePeerConnection(p.id);
      }
    });

    renderParticipantsList();
    showToast(`Conectado à sala "${appState.roomTitle}"`);
    playSound('room-joined');

    // Se já houver alguém transmitindo na sala, solicita o stream imediatamente
    if (data.currentScreenSharerId && data.currentScreenSharerId !== socket.id) {
      console.log(`🖥️ Anfitrião transmitindo (${data.currentScreenSharerId}). Solicitando transmissão de tela...`);
      socket.emit('request-screen-stream', { sharerId: data.currentScreenSharerId });
    }

    // Atualiza cabeçalho e sidebar
    const sbTitle = document.getElementById('sidebar-room-title');
    if (sbTitle) sbTitle.textContent = appState.roomTitle;
    const sbPin = document.getElementById('sidebar-room-pin-display');
    if (sbPin) sbPin.textContent = `PIN: ${appState.roomPin}`;
    const badgeType = document.getElementById('room-badge-type');
    if (badgeType) badgeType.textContent = appState.roomType === 'private' ? 'PRIVADA' : 'PÚBLICA';
  });

  // Novo participante entrou na sala
  socket.on('user-joined', ({ user }) => {
    appState.participants.set(user.id, user);
    renderParticipantsList();
    playSound('user-joined');
    addChatMessage({ sender: 'Sistema', text: `${user.name} entrou na sala.`, isSystem: true });

    // Cria a conexão peer para o novo participante
    const peer = getOrCreatePeerConnection(user.id);

    // Se já estivermos compartilhando tela, envia oferta com as faixas locais
    if (appState.isSharingScreen && appState.screenStream) {
      sendOfferToPeer(user.id, peer);
    }
  });

  // Re-solicitação de stream recebida pelo transmissor
  socket.on('screen-stream-requested', ({ from }) => {
    console.log(`📡 Usuário ${from} solicitou stream de tela.`);
    if (appState.isSharingScreen && appState.screenStream) {
      const peer = getOrCreatePeerConnection(from);
      sendOfferToPeer(from, peer);
    }
  });

  // Participante saiu
  socket.on('user-left', ({ userId, user }) => {
    const name = user ? user.name : 'Um participante';
    appState.participants.delete(userId);

    if (appState.peers.has(userId)) {
      try {
        appState.peers.get(userId).close();
      } catch (e) {}
      appState.peers.delete(userId);
    }

    if (appState.activeStreamOwner === userId) {
      resetVideoStream();
    }

    renderParticipantsList();
    playSound('user-left');
    addChatMessage({ sender: 'Sistema', text: `${name} saiu da sala.`, isSystem: true });
  });

  // Sinalização WebRTC robusta (Offers, Answers, ICE Candidates com Fila)
  socket.on('signal', async ({ from, signalData, type }) => {
    const peer = getOrCreatePeerConnection(from);

    try {
      if (signalData.type === 'offer') {
        await peer.setRemoteDescription(new RTCSessionDescription(signalData));

        // Despeja candidatos ICE pendentes que chegaram antes da offer
        if (peer.iceQueue && peer.iceQueue.length > 0) {
          for (const cand of peer.iceQueue) {
            try {
              await peer.addIceCandidate(cand);
            } catch (e) {
              console.warn('Erro ao drenar ICE prévio:', e);
            }
          }
          peer.iceQueue = [];
        }

        // Se estivermos compartilhando mídia local, anexa faixas antes de responder
        attachLocalTracksToPeer(peer);

        const answer = await peer.createAnswer();
        const tunedAnswerSdp = tuneSdpForZeroLatency(answer.sdp);
        const tunedAnswer = new RTCSessionDescription({ type: answer.type, sdp: tunedAnswerSdp });
        await peer.setLocalDescription(tunedAnswer);

        await optimizeVideoSender(peer);
        await optimizeAudioSenders(peer);
        optimizeReceivers(peer);

        const answerPayload = tunedAnswer.toJSON ? tunedAnswer.toJSON() : { type: tunedAnswer.type, sdp: tunedAnswer.sdp };
        socket.emit('signal', { to: from, signalData: answerPayload, type: 'answer' });

      } else if (signalData.type === 'answer') {
        if (peer.signalingState !== 'have-local-offer') return;
        await peer.setRemoteDescription(new RTCSessionDescription(signalData));
        optimizeReceivers(peer);

        // Despeja candidatos ICE pendentes
        if (peer.iceQueue && peer.iceQueue.length > 0) {
          for (const cand of peer.iceQueue) {
            try {
              await peer.addIceCandidate(cand);
            } catch (e) {
              console.warn('Erro ao drenar ICE na answer:', e);
            }
          }
          peer.iceQueue = [];
        }

        if (peer.needsRenegotiation) {
          peer.needsRenegotiation = false;
          sendOfferToPeer(from, peer);
        }

      } else if (signalData.type === 'candidate' || signalData.candidate !== undefined) {
        let rawCand = signalData.candidate !== undefined ? signalData.candidate : signalData;
        let candObj = null;

        if (typeof rawCand === 'string') {
          candObj = {
            candidate: rawCand,
            sdpMid: signalData.sdpMid !== undefined ? signalData.sdpMid : '0',
            sdpMLineIndex: signalData.sdpMLineIndex !== undefined ? signalData.sdpMLineIndex : 0
          };
        } else if (typeof rawCand === 'object' && rawCand !== null) {
          candObj = {
            candidate: rawCand.candidate,
            sdpMid: rawCand.sdpMid !== undefined ? rawCand.sdpMid : (signalData.sdpMid || '0'),
            sdpMLineIndex: rawCand.sdpMLineIndex !== undefined ? rawCand.sdpMLineIndex : (signalData.sdpMLineIndex || 0)
          };
        }

        if (candObj && candObj.candidate) {
          const candidateToApply = new RTCIceCandidate(candObj);
          if (peer.remoteDescription && peer.remoteDescription.type) {
            try {
              await peer.addIceCandidate(candidateToApply);
            } catch (e) {
              console.warn('Erro ao aplicar ICE candidate:', e);
            }
          } else {
            if (!peer.iceQueue) peer.iceQueue = [];
            peer.iceQueue.push(candidateToApply);
          }
        }
      }
    } catch (err) {
      console.warn('Erro ao processar sinal WebRTC:', err);
    }
  });

  // Estado de tela de participante
  socket.on('participant-screen-updated', ({ userId, userName, isSharing }) => {
    const p = appState.participants.get(userId);
    if (p) p.isSharingScreen = isSharing;
    renderParticipantsList();

    if (isSharing) {
      playSound('screen-started');
      addChatMessage({ sender: 'Sistema', text: `🖥️ ${userName || 'Participante'} começou a transmitir tela com som.`, isSystem: true });

      const peer = getOrCreatePeerConnection(userId);
      if (peer && peer.remoteStream && peer.remoteStream.getTracks().length > 0) {
        displayVideoStream(peer.remoteStream, userName || 'Participante', false);
      } else if (userId !== appState.user.id && (!appState.socket || userId !== appState.socket.id)) {
        // Solicita ativamente a transmissão para o transmissor renegociar
        console.log(`📡 Solicitando transmissão de tela de ${userId}...`);
        socket.emit('request-screen-stream', { sharerId: userId });
      }
    } else if (appState.activeStreamOwner === userId) {
      resetVideoStream();
    }
  });

  socket.on('new-chat-message', (msg) => {
    addChatMessage(msg);
  });
}

// ==========================================
// WEBRTC P2P CORE (INFALÍVEL E EM TEMPO REAL)
// ==========================================
function getOrCreatePeerConnection(peerId) {
  if (appState.peers.has(peerId)) {
    return appState.peers.get(peerId);
  }

  const peer = new RTCPeerConnection(ICE_SERVERS);
  peer.iceQueue = [];
  peer.remoteStream = new MediaStream();
  appState.peers.set(peerId, peer);

  // Envio de ICE Candidates formatados
  // Envio de ICE Candidates formatados
  peer.onicecandidate = (event) => {
    if (event.candidate && appState.socket) {
      const candJSON = event.candidate.toJSON ? event.candidate.toJSON() : {
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
        usernameFragment: event.candidate.usernameFragment
      };
      appState.socket.emit('signal', {
        to: peerId,
        signalData: {
          type: 'candidate',
          candidate: candJSON
        },
        type: 'ice'
      });
    }
  };

  // RECONHECIMENTO E EXIBIÇÃO DIRETA DAS FAIXAS DE VÍDEO E ÁUDIO
  peer.ontrack = (event) => {
    console.log(`📡 [WebRTC] Faixa recebida do peer ${peerId}:`, event.track.kind);
    optimizeReceivers(peer);

    // Junta todas as faixas (vídeo + som da tela + mic) em um único MediaStream estável.
    // Antes, o stream do microfone substituía o da tela no player e a imagem travava.
    if (!peer.remoteStream) {
      peer.remoteStream = new MediaStream();
    }
    const stream = peer.remoteStream;
    // Remove faixas antigas do mesmo tipo que já terminaram (re-transmissões)
    stream.getTracks().forEach(t => {
      if (t.readyState === 'ended') stream.removeTrack(t);
    });
    if (!stream.getTracks().some(t => t.id === event.track.id)) {
      stream.addTrack(event.track);
    }
    event.track.addEventListener('ended', () => {
      try { stream.removeTrack(event.track); } catch (e) {}
    });

    appState.activeRemoteStream = stream;
    appState.activeStreamOwner = peerId;

    const p = appState.participants.get(peerId);
    const streamerName = p ? p.name : 'Participante';

    // Exibe imediatamente o stream no player de vídeo
    displayVideoStream(stream, streamerName, false);

    // Quando o primeiro frame de vídeo decodificado chegar, força o play e atualização
    event.track.onunmute = () => {
      console.log(`🎥 [WebRTC] Faixa desmutada e ativa:`, event.track.kind);
      displayVideoStream(stream, streamerName, false);
    };
  };

  peer.oniceconnectionstatechange = () => {
    console.log(`📡 [WebRTC] ICE com ${peerId}: ${peer.iceConnectionState}`);
    if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') {
      const p = appState.participants.get(peerId);
      if (p && p.isSharingScreen && peer.remoteStream) {
        displayVideoStream(peer.remoteStream, p.name, false);
      }
    }
  };

  return peer;
}

function attachLocalTracksToPeer(peer) {
  if (appState.screenStream) {
    const senders = peer.getSenders();
    appState.screenStream.getTracks().forEach(track => {
      const matchingSender = senders.find(s => s.track && s.track.kind === track.kind);
      if (matchingSender) {
        matchingSender.replaceTrack(track).catch(() => {});
      } else {
        const unusedSender = senders.find(s => !s.track);
        if (unusedSender) {
          unusedSender.replaceTrack(track).catch(() => {});
        } else {
          try {
            peer.addTrack(track, appState.screenStream);
          } catch (e) {
            console.warn('Erro ao anexar track:', e);
          }
        }
      }
    });
  }

  if (appState.micStream && appState.isMicActive) {
    const senders = peer.getSenders();
    appState.micStream.getAudioTracks().forEach(track => {
      const exists = senders.some(s => s.track && s.track.id === track.id);
      if (!exists) {
        try {
          peer.addTrack(track, appState.micStream);
        } catch (e) {
          console.warn('Erro ao anexar mic track:', e);
        }
      }
    });
  }
}

async function sendOfferToPeer(peerId, peer) {
  // Evita ofertas simultâneas para o mesmo peer (o host recebia user-joined e
  // request-screen-stream juntos e mandava duas ofertas, quebrando a negociação).
  if (!peer.makingOffer && peer.signalingState === 'have-local-offer' &&
      Date.now() - (peer.offerSentAt || 0) > 8000) {
    try { await peer.setLocalDescription({ type: 'rollback' }); } catch (e) {}
  }
  if (peer.makingOffer || peer.signalingState !== 'stable') {
    peer.needsRenegotiation = true;
    return;
  }
  peer.makingOffer = true;
  try {
    attachLocalTracksToPeer(peer);

    const offer = await peer.createOffer({
      offerToReceiveVideo: true,
      offerToReceiveAudio: true
    });

    const tunedOfferSdp = tuneSdpForZeroLatency(offer.sdp);
    const tunedOffer = new RTCSessionDescription({ type: offer.type, sdp: tunedOfferSdp });
    await peer.setLocalDescription(tunedOffer);

    await optimizeVideoSender(peer);
    await optimizeAudioSenders(peer);

    const offerPayload = tunedOffer.toJSON ? tunedOffer.toJSON() : { type: tunedOffer.type, sdp: tunedOffer.sdp };
    if (appState.socket) {
      console.log(`📤 Enviando oferta WebRTC Zero Delay para ${peerId}...`);
      appState.socket.emit('signal', {
        to: peerId,
        signalData: offerPayload,
        type: 'offer'
      });
    }
  } catch (err) {
    console.warn('Erro ao criar offer para peer:', err);
  } finally {
    peer.makingOffer = false;
    peer.offerSentAt = Date.now();
  }
}

// ==========================================
// COMPARTILHAMENTO DE TELA (COM ÁUDIO & 60 FPS)
// ==========================================
async function startScreenShare() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    showToast('Aviso: Navegador não suporta captura ou requer localhost.');
    return;
  }

  try {
    let width = 1920;
    let height = 1080;
    if (appState.settings.resolution === 720) { width = 1280; height = 720; }
    else if (appState.settings.resolution === 1440) { width = 2560; height = 1440; }

    const options = {
      video: {
        cursor: 'always',
        frameRate: { ideal: appState.settings.fps, max: appState.settings.fps },
        width: { ideal: width, max: width },
        height: { ideal: height, max: height },
        // Redimensiona 2K/4K para o perfil escolhido antes de codificar.
        resizeMode: 'crop-and-scale'
      },
      // Restrições detalhadas em getDisplayMedia quebram em alguns navegadores.
      // Solicita áudio e usa os parâmetros oferecidos pelo sistema operacional.
      audio: true,
      systemAudio: 'include',
      surfaceSwitching: 'include',
      selfBrowserSurface: 'exclude',
      monitorTypeSurfaces: 'include'
    };

    const stream = await navigator.mediaDevices.getDisplayMedia(options);
    appState.screenStream = stream;
    appState.isSharingScreen = true;

    // Em 30 FPS prioriza texto/nitidez; em 60 FPS prioriza movimento de jogos.
    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length > 0) {
      const vTrack = videoTracks[0];
      if ('contentHint' in vTrack) {
        vTrack.contentHint = appState.settings.fps >= 60 ? 'motion' : 'detail';
      }
    }

    const audioTracks = stream.getAudioTracks();
    const hasAudio = audioTracks.length > 0;
    if (hasAudio && 'contentHint' in audioTracks[0]) {
      audioTracks[0].contentHint = 'music';
    }
    const audioSettings = hasAudio && audioTracks[0].getSettings ? audioTracks[0].getSettings() : {};
    const sampleRate = audioSettings.sampleRate || 48000;

    const audioMetric = document.getElementById('metric-audio-state');
    const audioStat = document.getElementById('stat-audio');

    if (hasAudio) {
      if (audioMetric) {
        audioMetric.textContent = `🔊 Áudio capturado (${Math.round(sampleRate / 1000)} kHz)`;
        audioMetric.style.color = '#10b981';
      }
      if (audioStat) audioStat.textContent = `${Math.round(sampleRate / 1000)} kHz 🔊`;
      showToast('🔊 Transmitindo tela e som do sistema com sucesso!');
    } else {
      if (audioMetric) {
        audioMetric.textContent = 'Vídeo Ativo (Sem Som Marcado)';
        audioMetric.style.color = '#a1a1aa';
      }
      showToast('Dica: Na janela do navegador, marque "Compartilhar áudio" para som!');
    }

    // Exibe a tela local imediatamente no player
    displayVideoStream(stream, `${appState.user.name} (Você)`, true);
    playSound('screen-started');

    // Envia oferta com as novas faixas para todos os participantes conectados
    appState.participants.forEach((p, pId) => {
      if (pId !== appState.user.id && (!appState.socket || pId !== appState.socket.id)) {
        sendOfferToPeer(pId, getOrCreatePeerConnection(pId));
      }
    });

    if (appState.socket) {
      appState.socket.emit('screen-share-state', { isSharing: true });
    }

    const btn = document.getElementById('btn-toggle-screen');
    if (btn) {
      btn.textContent = '⏹️ PARAR TRANSMISSÃO';
      btn.classList.add('danger');
      btn.classList.remove('primary');
    }

    // Quando encerra pelo botão nativo do Chrome
    stream.getVideoTracks()[0].onended = () => {
      stopScreenShare();
    };

  } catch (err) {
    if (err.name === 'NotAllowedError') {
      showToast('Seleção de tela cancelada.');
    } else {
      console.error('Erro ao compartilhar tela:', err);
      showToast('Erro: ' + err.message);
    }
  }
}

function stopScreenShare() {
  if (appState.screenStream) {
    appState.screenStream.getTracks().forEach(t => t.stop());
    appState.screenStream = null;
  }

  appState.isSharingScreen = false;
  const btn = document.getElementById('btn-toggle-screen');
  if (btn) {
    btn.textContent = '🖥️ TRANSMITIR TELA';
    btn.classList.remove('danger');
    btn.classList.add('primary');
  }

  // Remove tracks de vídeo de todos os peers
  appState.peers.forEach(peer => {
    peer.getSenders().forEach(sender => {
      if (sender.track && sender.track.kind === 'video') {
        try { peer.removeTrack(sender); } catch(e){}
      }
    });
  });

  if (appState.socket) {
    appState.socket.emit('screen-share-state', { isSharing: false });
  }

  if (appState.activeStreamOwner === appState.user.id || !appState.activeRemoteStream) {
    resetVideoStream();
  }

  showToast('Compartilhamento de tela encerrado.');
}

function toggleScreenShare() {
  if (appState.isSharingScreen) {
    stopScreenShare();
  } else {
    startScreenShare();
  }
}

// ==========================================
// EXIBIÇÃO DE VÍDEO (PLAYER & AUTOPLAY UNMUTE)
// ==========================================
let metricsInterval = null;
let previousVideoStats = null;

function displayVideoStream(stream, streamerName, isLocal) {
  const videoEl = document.getElementById('main-stream-video');
  const emptyCard = document.getElementById('empty-stream-card');
  const localGameCard = document.getElementById('local-game-mode-card');
  const overlay = document.getElementById('video-overlay-controls');
  const titleEl = document.getElementById('active-piece-title');
  const streamerNameEl = document.getElementById('current-streamer-name');
  const unmuteBanner = document.getElementById('unmute-banner');

  if (emptyCard) emptyCard.classList.add('hidden');

  if (isLocal) {
    if (appState.gameModeEnabled && !appState.showLocalPreview) {
      // Modo Jogo Anti-Piscar: Pausa a re-renderização local na GPU para que o FiveM não dispute buffer
      if (videoEl) {
        videoEl.classList.add('hidden');
        try { videoEl.pause(); } catch (e) {}
      }
      if (localGameCard) localGameCard.classList.remove('hidden');
    } else {
      if (localGameCard) localGameCard.classList.add('hidden');
      if (videoEl && stream) {
        videoEl.classList.remove('hidden');
        if (videoEl.srcObject !== stream) videoEl.srcObject = stream;
        videoEl.muted = true;
        videoEl.play().catch(e => console.log('Play local:', e));
      }
    }
  } else {
    // Espectador remoto (amigo assistindo): exibe em tela cheia com áudio
    if (localGameCard) localGameCard.classList.add('hidden');
    if (videoEl && stream) {
      videoEl.classList.remove('hidden');
      if (videoEl.srcObject !== stream) videoEl.srcObject = stream;

      const tryPlay = () => {
        // Sempre tenta com som (exceto modo surdo ou se o navegador ainda exige um clique)
        const canAutoplayAudio = !navigator.userActivation || navigator.userActivation.hasBeenActive;
        videoEl.muted = !!appState.isDeafened || !canAutoplayAudio;
        if (!canAutoplayAudio && !appState.isDeafened && unmuteBanner) unmuteBanner.classList.remove('hidden');
        const p = videoEl.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (unmuteBanner && !videoEl.muted) unmuteBanner.classList.add('hidden');
          }).catch(err => {
            console.log('Autoplay com áudio restrito pelo navegador. Tocando vídeo mutado primeiro:', err.message);
            videoEl.muted = true;
            videoEl.play().catch(e => console.warn('Erro ao tocar mutado:', e));
            if (unmuteBanner) unmuteBanner.classList.remove('hidden');
          });
        }
      };
      tryPlay();
    }
  }

  // Monitora carregamento de dimensões do vídeo e zera latência interna
  if (videoEl) {
    videoEl.playsInline = true;
    if ('latencyHint' in videoEl) {
      try { videoEl.latencyHint = 0; } catch (e) {}
    }
    videoEl.onloadedmetadata = () => {
      updateVideoMetrics();
      videoEl.play().catch(() => {});
    };
    videoEl.onresize = () => {
      updateVideoMetrics();
    };
  }

  if (overlay) overlay.classList.remove('hidden');
  if (titleEl) titleEl.textContent = `TRANSMISSÃO: ${streamerName.toUpperCase()}`;
  if (streamerNameEl) streamerNameEl.textContent = streamerName;

  updateVideoMetrics();

  if (metricsInterval) clearInterval(metricsInterval);
  metricsInterval = setInterval(updateVideoMetrics, 1500);
}

async function updateVideoMetrics() {
  const videoEl = document.getElementById('main-stream-video');
  if (!videoEl) return;

  const w = videoEl.videoWidth;
  const h = videoEl.videoHeight;
  let fps = 0;
  let latencyMs = null;
  let bitrateMbps = null;

  const peer = appState.activeStreamOwner && appState.peers.get(appState.activeStreamOwner);
  if (peer && peer.getStats) {
    try {
      const stats = await peer.getStats();
      let inboundVideo = null;
      stats.forEach(report => {
        if (report.type === 'inbound-rtp' && report.kind === 'video' && !report.isRemote) inboundVideo = report;
        if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime != null) {
          latencyMs = Math.round(report.currentRoundTripTime * 1000);
        }
      });
      if (inboundVideo) {
        fps = Math.round(inboundVideo.framesPerSecond || 0);
        if (previousVideoStats && inboundVideo.timestamp > previousVideoStats.timestamp) {
          const bits = (inboundVideo.bytesReceived - previousVideoStats.bytesReceived) * 8;
          bitrateMbps = bits / ((inboundVideo.timestamp - previousVideoStats.timestamp) / 1000) / 1_000_000;
        }
        previousVideoStats = { timestamp: inboundVideo.timestamp, bytesReceived: inboundVideo.bytesReceived };
      }
    } catch (error) {
      console.debug('Métricas WebRTC indisponíveis:', error);
    }
  } else if (appState.isSharingScreen) {
    const track = appState.screenStream && appState.screenStream.getVideoTracks()[0];
    const settings = track && track.getSettings ? track.getSettings() : {};
    fps = Math.round(settings.frameRate || appState.settings.fps);
  }

  if (w && h) {
    const metricsEl = document.getElementById('current-stream-metrics');
    const metricParts = [`${fps || '—'} FPS`, `${h}p (${w}x${h})`];
    if (bitrateMbps != null) metricParts.push(`${bitrateMbps.toFixed(1)} Mbps`);
    if (latencyMs != null) metricParts.push(`${latencyMs} ms RTT`);
    if (metricsEl) metricsEl.textContent = metricParts.join(' • ');

    const statFps = document.getElementById('stat-fps');
    if (statFps) statFps.textContent = fps ? `${fps} FPS` : '— FPS';

    const statRes = document.getElementById('stat-resolution');
    if (statRes) statRes.textContent = `${h}p`;

    const statLat = document.getElementById('stat-latency');
    if (statLat) statLat.textContent = latencyMs != null ? `${latencyMs} ms` : 'P2P';

    const metricLatency = document.getElementById('metric-latency');
    if (metricLatency) metricLatency.textContent = latencyMs != null ? `${latencyMs} ms RTT` : 'P2P direto';
  }
}

function resetVideoStream() {
  const videoEl = document.getElementById('main-stream-video');
  const emptyCard = document.getElementById('empty-stream-card');
  const localGameCard = document.getElementById('local-game-mode-card');
  const overlay = document.getElementById('video-overlay-controls');
  const titleEl = document.getElementById('active-piece-title');
  const unmuteBanner = document.getElementById('unmute-banner');

  if (metricsInterval) clearInterval(metricsInterval);
  previousVideoStats = null;
  if (videoEl) {
    videoEl.srcObject = null;
    videoEl.classList.add('hidden');
  }
  if (localGameCard) localGameCard.classList.add('hidden');
  if (overlay) overlay.classList.add('hidden');
  if (unmuteBanner) unmuteBanner.classList.add('hidden');
  if (emptyCard) emptyCard.classList.remove('hidden');

  if (titleEl) titleEl.textContent = 'Nenhuma tela transmitida ainda';
  appState.activeRemoteStream = null;
  appState.activeStreamOwner = null;
}

window.unmuteRemoteVideo = function() {
  const videoEl = document.getElementById('main-stream-video');
  const unmuteBanner = document.getElementById('unmute-banner');
  if (videoEl) {
    videoEl.muted = false;
    videoEl.play().catch(() => {});
  }
  if (unmuteBanner) unmuteBanner.classList.add('hidden');
  showToast('🔊 Áudio ativado com sucesso!');
};

// Qualquer clique/tecla na página libera o som da transmissão remota
['pointerdown', 'keydown'].forEach(evt => {
  document.addEventListener(evt, () => {
    const videoEl = document.getElementById('main-stream-video');
    const watchingRemote = appState.activeStreamOwner && appState.activeStreamOwner !== appState.user.id;
    if (videoEl && watchingRemote && videoEl.muted && !appState.isDeafened) {
      videoEl.muted = false;
      videoEl.play().catch(() => {});
      const unmuteBanner = document.getElementById('unmute-banner');
      if (unmuteBanner) unmuteBanner.classList.add('hidden');
    }
  }, { capture: true });
});

// ==========================================
// ENTRAR / CRIAR SALA (COM VALIDAÇÃO DE NOME & SENHA)
// ==========================================
function submitHomeRoom() {
  // 1. Validação Obrigatória do Nome
  const nameInput = document.getElementById('home-user-name');
  const userName = (nameInput ? nameInput.value : '').trim();

  if (!userName) {
    showToast('⚠️ Por favor, digite seu nome / apelido antes de entrar!');
    if (nameInput) nameInput.focus();
    return;
  }

  appState.user.name = userName;
  localStorage.setItem('golive_username', userName);

  // 2. Nome da Sala
  const roomNameInput = document.getElementById('home-room-name');
  let roomName = (roomNameInput ? roomNameInput.value : '').trim();
  if (!roomName) {
    roomName = (appState.selectedRoomType === 'private' ? 'Privada_' : 'Sala_') + Math.floor(1000 + Math.random() * 9000);
  }

  // 3. Senha se for Privada
  let password = '';
  if (appState.selectedRoomType === 'private') {
    const passInput = document.getElementById('home-room-password');
    password = (passInput ? passInput.value : '').trim();
    if (!password) {
      showToast('⚠️ Defina uma senha ou PIN para sua sala privada!');
      if (passInput) passInput.focus();
      return;
    }
  }

  joinRoom(roomName, appState.selectedRoomType, password);
}

function joinRoom(roomName, type = 'public', password = '') {
  if (!roomName || !roomName.trim()) return;
  const cleanRoom = roomName.trim();

  // Garante que o usuário tem nome
  if (!appState.user.name || !appState.user.name.trim()) {
    const saved = localStorage.getItem('golive_username');
    if (saved && saved.trim()) {
      appState.user.name = saved.trim();
    } else {
      showToast('⚠️ Digite seu nome antes de entrar!');
      const input = document.getElementById('home-user-name') || document.getElementById('invite-user-name');
      if (input) input.focus();
      return;
    }
  }

  if (appState.isSharingScreen) stopScreenShare();

  appState.peers.forEach(p => p.close());
  appState.peers.clear();

  appState.currentRoom = cleanRoom;
  appState.roomTitle = cleanRoom;
  appState.roomType = type;
  appState.roomPassword = password;

  const newUrl = `${window.location.pathname}?room=${encodeURIComponent(cleanRoom)}`;
  window.history.pushState({}, '', newUrl);

  const joinPayload = {
    roomId: cleanRoom,
    user: appState.user,
    roomType: type,
    roomTitle: cleanRoom,
    password: password
  };

  if (appState.socket && appState.socket.connected) {
    appState.socket.emit('join-room', joinPayload);
  } else if (appState.socket) {
    showToast('Conectando à sala...');
    appState.socket.once('connect', () => {
      appState.socket.emit('join-room', joinPayload);
    });
  }
}

function submitInviteJoin() {
  const input = document.getElementById('invite-user-name');
  const name = (input ? input.value : '').trim();
  const targetRoom = input ? input.getAttribute('data-target-room') : '';

  if (!name) {
    showToast('⚠️ Por favor, digite seu nome ou apelido!');
    if (input) input.focus();
    return;
  }

  appState.user.name = name;
  localStorage.setItem('golive_username', name);

  const homeUser = document.getElementById('home-user-name');
  if (homeUser) homeUser.value = name;

  joinRoom(targetRoom || 'Geral', 'public');
}

window.quickFillRoom = function(name, type, defaultPin) {
  // Preenche nome e tipo no form
  const inputRoom = document.getElementById('home-room-name');
  if (inputRoom) inputRoom.value = name;
  selectRoomType(type);

  if (type === 'private' && defaultPin) {
    const passInput = document.getElementById('home-room-password');
    if (passInput) passInput.value = defaultPin;
  }

  submitHomeRoom();
};

window.selectRoomType = function(type) {
  appState.selectedRoomType = type;
  const btnPub = document.getElementById('home-btn-public');
  const btnPriv = document.getElementById('home-btn-private');
  const passBlock = document.getElementById('home-password-block');
  const hint = document.getElementById('home-room-hint');

  if (type === 'public') {
    if (btnPub) btnPub.classList.add('active');
    if (btnPriv) btnPriv.classList.remove('active');
    if (passBlock) passBlock.classList.add('hidden');
    if (hint) hint.textContent = 'Aparece na lista de salas públicas.';
  } else {
    if (btnPriv) btnPriv.classList.add('active');
    if (btnPub) btnPub.classList.remove('active');
    if (passBlock) passBlock.classList.remove('hidden');
    if (hint) hint.textContent = 'Protegida por senha. Quem entrar precisa digitar a senha!';
  }
};

// ==========================================
// MODAL DE SENHA DE SALA PRIVADA
// ==========================================
function openPasswordModal(roomTitle, hasError = false) {
  const modal = document.getElementById('modal-private-password');
  const titleEl = document.getElementById('modal-password-room-title');
  const errorEl = document.getElementById('modal-password-error');
  const inputEl = document.getElementById('modal-password-input');

  if (modal) modal.classList.remove('hidden');
  if (titleEl) titleEl.textContent = `SALA PRIVADA: ${roomTitle.toUpperCase()}`;
  if (errorEl) errorEl.style.display = hasError ? 'block' : 'none';
  if (inputEl) {
    inputEl.value = '';
    inputEl.focus();
  }
}

window.closePasswordModal = function() {
  const modal = document.getElementById('modal-private-password');
  if (modal) modal.classList.add('hidden');
  const errorEl = document.getElementById('modal-password-error');
  if (errorEl) errorEl.style.display = 'none';
};

function submitPasswordModal() {
  const input = document.getElementById('modal-password-input');
  const password = (input ? input.value : '').trim();

  if (!password) {
    showToast('Digite a senha da sala.');
    return;
  }

  if (appState.pendingPasswordRoomId) {
    joinRoom(appState.pendingPasswordRoomId, 'private', password);
  }
}

// ==========================================
// PARTICIPANTES
// ==========================================
function renderParticipantsList() {
  const list = document.getElementById('pieces-list');
  const countBadge = document.getElementById('pieces-count-tag');
  const statPart = document.getElementById('stat-participants');
  if (!list) return;

  const allParticipants = [];

  if (appState.isInRoom) {
    allParticipants.push({
      id: appState.user.id || 'local',
      name: `${appState.user.name} (Você)`,
      isHost: appState.isHost,
      isSharingScreen: appState.isSharingScreen,
      isMe: true
    });

    appState.participants.forEach(p => {
      if (p.id === appState.user.id) return;
      allParticipants.push({
        id: p.id,
        name: p.name,
        isHost: p.isHost,
        isSharingScreen: p.isSharingScreen,
        isMe: false
      });
    });
  }

  const total = allParticipants.length;
  if (countBadge) countBadge.textContent = `${total} ${total === 1 ? 'pessoa' : 'pessoas'}`;
  if (statPart) statPart.textContent = total;

  list.innerHTML = '';

  if (filteredParticipants(allParticipants).length === 0) {
    list.innerHTML = `<div style="padding: 20px; text-align: center; color: var(--text-dim); font-size: 11.5px;">Nenhum participante.</div>`;
    return;
  }

  filteredParticipants(allParticipants).forEach(p => {
    const card = document.createElement('div');
    card.className = `piece-card ${p.isSharingScreen ? 'active' : ''}`;
    if (p.isSharingScreen && !p.isMe) {
      card.style.cursor = 'pointer';
      card.title = `Clique para assistir à transmissão de ${p.name}`;
      card.onclick = () => {
        const peer = getOrCreatePeerConnection(p.id);
        if (peer.remoteStream && peer.remoteStream.getTracks().length > 0) {
          displayVideoStream(peer.remoteStream, p.name, false);
          showToast(`Conectado à tela de ${p.name}!`);
        } else {
          showToast(`Solicitando transmissão de ${p.name}...`);
          if (appState.socket) {
            appState.socket.emit('request-screen-stream', { sharerId: p.id });
          }
        }
      };
    }
    card.innerHTML = `
      <div class="piece-card-top">
        <div class="piece-card-icon">${p.isSharingScreen ? '🖥️' : '👤'}</div>
        <div class="piece-card-info">
          <div class="piece-card-title">${escapeHtml(p.name)}</div>
          <div class="piece-card-id">${p.id.substring(0, 8)} • ${p.isHost ? 'ANFITRIÃO' : 'CONVIDADO'}</div>
        </div>
      </div>
      <div class="piece-card-bottom">
        <span class="tag-gender-badge ${p.isSharingScreen ? 'both' : 'male'}">
          ${p.isSharingScreen ? (p.isMe ? 'TRANSMITINDO' : '▶ ASSISTIR') : 'CONECTADO'}
        </span>
        <span class="tag-texture-count">60 FPS</span>
      </div>
    `;
    list.appendChild(card);
  });
}

function filteredParticipants(list) {
  return list;
}

function updateHeaderRoomBar() {
  const bar = document.getElementById('current-room-text');
  if (bar) {
    bar.textContent = `${appState.roomTitle} (PIN: ${appState.roomPin}) • ${appState.roomType === 'private' ? 'Privada (Com Senha)' : 'Pública'}`;
  }
}

// ==========================================
// CONTROLES DE ÁUDIO E MICROFONE
// ==========================================
async function toggleMic() {
  const btn = document.getElementById('btn-toggle-mic');
  if (!appState.isMicActive) {
    try {
      if (!appState.micStream) {
        appState.micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true }
        });
      }
      appState.micStream.getAudioTracks().forEach(t => t.enabled = true);
      appState.isMicActive = true;
      appState.peers.forEach((peer, peerId) => sendOfferToPeer(peerId, peer));
      if (btn) {
        btn.classList.add('active');
        btn.textContent = '🎤 MIC ATIVO';
      }
      showToast('Microfone ativado');
    } catch (err) {
      showToast('Microfone não encontrado ou bloqueado.');
    }
  } else {
    if (appState.micStream) {
      appState.micStream.getAudioTracks().forEach(t => t.enabled = false);
    }
    appState.isMicActive = false;
    if (btn) {
      btn.classList.remove('active');
      btn.textContent = '🎤 MICROFONE';
    }
    showToast('Microfone desativado');
  }
}

function toggleAudioListen() {
  const btn = document.getElementById('btn-toggle-audio-listen');
  const videoEl = document.getElementById('main-stream-video');
  appState.isDeafened = !appState.isDeafened;

  if (appState.isDeafened) {
    if (videoEl) videoEl.muted = true;
    if (btn) {
      btn.classList.add('danger');
      btn.textContent = '🔇 SOM MUTADO';
    }
    showToast('Som da chamada silenciado');
  } else {
    if (videoEl && appState.activeStreamOwner !== appState.user.id) {
      videoEl.muted = false;
    }
    if (btn) {
      btn.classList.remove('danger');
      btn.textContent = '🎧 SOM SALA';
    }
    showToast('Som da chamada reativado');
  }
}

// ==========================================
// LISTENERS & EVENTOS DE TELA
// ==========================================
function initUserInputs() {
  const homeUser = document.getElementById('home-user-name');
  const roomUser = document.getElementById('room-user-name-input');

  const saved = localStorage.getItem('golive_username') || '';
  appState.user.name = saved;

  if (homeUser) homeUser.value = saved;
  if (roomUser) roomUser.value = saved;

  if (homeUser) {
    homeUser.addEventListener('input', (e) => {
      appState.user.name = e.target.value.trim();
      localStorage.setItem('golive_username', appState.user.name);
      if (roomUser) roomUser.value = appState.user.name;
    });
  }

  if (roomUser) {
    roomUser.addEventListener('change', (e) => {
      appState.user.name = e.target.value.trim() || 'Usuário';
      localStorage.setItem('golive_username', appState.user.name);
      if (homeUser) homeUser.value = appState.user.name;
      if (appState.socket && appState.isInRoom) {
        appState.socket.emit('update-profile', { name: appState.user.name });
      }
      renderParticipantsList();
      showToast('Nome atualizado: ' + appState.user.name);
    });
  }
}

function initEventListeners() {
  // CLIQUE NA LOGO -> VOLTA PARA A HOME
  const brandBtn = document.getElementById('brand-home-btn');
  if (brandBtn) brandBtn.addEventListener('click', goToHome);

  // BOTÕES DE SAIR DA SALA -> VOLTAM PARA A HOME
  const btnLeaveHeader = document.getElementById('btn-header-leave');
  if (btnLeaveHeader) btnLeaveHeader.addEventListener('click', goToHome);

  const btnDisconnect = document.getElementById('btn-disconnect-call');
  if (btnDisconnect) btnDisconnect.addEventListener('click', goToHome);

  // CRIAR SALA NA HOME
  const btnSubmit = document.getElementById('btn-submit-room');
  if (btnSubmit) btnSubmit.addEventListener('click', submitHomeRoom);

  const homeInput = document.getElementById('home-room-name');
  if (homeInput) {
    homeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitHomeRoom();
    });
  }

  // MODO JOGO (ANTI-PISCAR PARA FIVEM / DIRECTX)
  const btnGameMode = document.getElementById('btn-toggle-game-mode');
  if (btnGameMode) {
    btnGameMode.addEventListener('click', () => {
      appState.gameModeEnabled = !appState.gameModeEnabled;
      btnGameMode.classList.toggle('active', appState.gameModeEnabled);
      showToast(appState.gameModeEnabled ? '🎮 Modo Jogo (Anti-Piscar) ATIVADO!' : 'Modo Jogo Desativado.');
      if (appState.isSharingScreen && appState.screenStream) {
        displayVideoStream(appState.screenStream, `${appState.user.name} (Você)`, true);
      }
    });
  }

  const btnLocalPreview = document.getElementById('btn-toggle-local-preview');
  if (btnLocalPreview) {
    btnLocalPreview.addEventListener('click', () => {
      appState.showLocalPreview = !appState.showLocalPreview;
      if (appState.isSharingScreen && appState.screenStream) {
        displayVideoStream(appState.screenStream, `${appState.user.name} (Você)`, true);
      }
    });
  }

  // TRANSMITIR TELA
  const btnScreen = document.getElementById('btn-toggle-screen');
  if (btnScreen) btnScreen.addEventListener('click', toggleScreenShare);

  const btnEmptyScreen = document.getElementById('btn-empty-start-screen');
  if (btnEmptyScreen) btnEmptyScreen.addEventListener('click', toggleScreenShare);

  // MIC E SOM
  const btnMic = document.getElementById('btn-toggle-mic');
  if (btnMic) btnMic.addEventListener('click', toggleMic);

  const btnAudio = document.getElementById('btn-toggle-audio-listen');
  if (btnAudio) btnAudio.addEventListener('click', toggleAudioListen);

  // CONVITE DIRETO PARA SALA
  const btnInviteJoin = document.getElementById('btn-confirm-invite-join');
  if (btnInviteJoin) btnInviteJoin.addEventListener('click', submitInviteJoin);

  const inviteUserInput = document.getElementById('invite-user-name');
  if (inviteUserInput) {
    inviteUserInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitInviteJoin();
    });
  }

  // COPIAR LINK INTELIGENTE (PÚBLICO PARA A INTERNET OU REDE LOCAL)
  const handleCopyLink = async (triggerBtn) => {
    await fetchServerInfo();
    let baseUrl = window.location.origin;

    if (serverNetworkInfo) {
      if (serverNetworkInfo.tunnelUrl) {
        baseUrl = serverNetworkInfo.tunnelUrl;
      } else if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        baseUrl = serverNetworkInfo.lanUrl || window.location.origin;
      }
    }

    const url = `${baseUrl}/?room=${encodeURIComponent(appState.currentRoom || '')}`;
    try {
      await navigator.clipboard.writeText(url);
      if (triggerBtn) {
        const orig = triggerBtn.textContent;
        triggerBtn.textContent = '✓ COPIADO!';
        setTimeout(() => { triggerBtn.textContent = orig; }, 2000);
      }
      showToast('🔗 Link da sala copiado! Envie para seus amigos.');
    } catch (e) {
      prompt('Copie o link da sala:', url);
    }
  };

  const btnCopy = document.getElementById('btn-copy-room-link');
  if (btnCopy) {
    btnCopy.addEventListener('click', () => handleCopyLink(btnCopy));
  }

  const btnSidebarCopy = document.getElementById('btn-sidebar-copy-link');
  if (btnSidebarCopy) {
    btnSidebarCopy.addEventListener('click', () => handleCopyLink(btnSidebarCopy));
  }

  // NOVA ABA
  const btnNewTab = document.getElementById('btn-open-tab-direct');
  if (btnNewTab) {
    btnNewTab.addEventListener('click', () => {
      const url = `${window.location.origin}/?room=${encodeURIComponent(appState.currentRoom || '')}`;
      window.open(url, '_blank');
    });
  }

  // VOLUME
  const volSlider = document.getElementById('stream-volume-slider');
  if (volSlider) {
    volSlider.addEventListener('input', (e) => {
      const video = document.getElementById('main-stream-video');
      if (video) {
        const val = parseFloat(e.target.value) / 100;
        video.volume = val;
        if (val > 0) {
          video.muted = false;
          const unmuteBanner = document.getElementById('unmute-banner');
          if (unmuteBanner) unmuteBanner.classList.add('hidden');
        }
      }
    });
  }

  // AJUSTES DE TRANSMISSÃO (CHIPS DE FPS E RESOLUÇÃO)
  const chipButtons = document.querySelectorAll('.btn-texture-chip');
  chipButtons.forEach(btn => {
    btn.addEventListener('click', async () => {
      const fps = btn.getAttribute('data-fps');
      const res = btn.getAttribute('data-res');

      if (fps) {
        document.querySelectorAll('.btn-texture-chip[data-fps]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        appState.settings.fps = parseInt(fps, 10);
        showToast(`Taxa de transmissão ajustada para ${fps} FPS`);
      }

      if (res) {
        document.querySelectorAll('.btn-texture-chip[data-res]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        appState.settings.resolution = parseInt(res, 10);
        showToast(`Resolução ajustada para ${res}p`);
      }

      // Se estiver transmitindo no momento, aplica as novas configurações em tempo real
      if (appState.isSharingScreen && appState.screenStream) {
        const vTrack = appState.screenStream.getVideoTracks()[0];
        if (vTrack && vTrack.applyConstraints) {
          let w = 1920, h = 1080;
          if (appState.settings.resolution === 720) { w = 1280; h = 720; }
          else if (appState.settings.resolution === 1440) { w = 2560; h = 1440; }

          vTrack.applyConstraints({
            frameRate: { ideal: appState.settings.fps, max: appState.settings.fps },
            width: { ideal: w, max: w },
            height: { ideal: h, max: h },
            resizeMode: 'crop-and-scale'
          }).catch(e => console.warn('Não foi possível aplicar constraints dinamicamente:', e));
          if ('contentHint' in vTrack) {
            vTrack.contentHint = appState.settings.fps >= 60 ? 'motion' : 'detail';
          }
          appState.peers.forEach(peer => {
            optimizeVideoSender(peer);
          });
        }
      }
    });
  });

  // FULLSCREEN & PIP
  const btnPip = document.getElementById('btn-pip');
  if (btnPip) {
    btnPip.addEventListener('click', async () => {
      const video = document.getElementById('main-stream-video');
      if (!video) return;
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch(e) {
        showToast('PiP indisponível.');
      }
    });
  }

  const btnFs = document.getElementById('btn-fullscreen');
  if (btnFs) {
    btnFs.addEventListener('click', () => {
      const wrapper = document.getElementById('viewer-wrapper');
      if (!wrapper) return;
      if (!document.fullscreenElement) wrapper.requestFullscreen().catch(() => {});
      else document.exitFullscreen().catch(() => {});
    });
  }

  // GRAVAÇÃO
  const btnRec = document.getElementById('btn-record-call');
  if (btnRec) btnRec.addEventListener('click', toggleRecording);

  // MODAL DE SENHA
  const btnSubmitPass = document.getElementById('btn-submit-password');
  if (btnSubmitPass) btnSubmitPass.addEventListener('click', submitPasswordModal);

  const passInputModal = document.getElementById('modal-password-input');
  if (passInputModal) {
    passInputModal.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitPasswordModal();
    });
  }

  // CHAT
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  if (chatForm && chatInput) {
    chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;
      if (appState.socket && appState.isInRoom) {
        appState.socket.emit('send-chat', { text, sender: appState.user.name });
      }
      chatInput.value = '';
    });
  }
}

// ==========================================
// GRAVAÇÃO LOCAL
// ==========================================
function toggleRecording() {
  const btn = document.getElementById('btn-record-call');
  if (appState.isRecording) {
    if (appState.mediaRecorder) appState.mediaRecorder.stop();
    appState.isRecording = false;
    if (btn) {
      btn.textContent = '● Gravar Chamada';
      btn.style.color = '#ffffff';
    }
    showToast('Gravação finalizada! Baixando arquivo...');
  } else {
    const video = document.getElementById('main-stream-video');
    const stream = (video && video.srcObject) || appState.screenStream;
    if (!stream) {
      showToast('Nenhuma tela ativa para gravar!');
      return;
    }

    try {
      appState.recordedChunks = [];
      appState.mediaRecorder = new MediaRecorder(stream);
      appState.mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) appState.recordedChunks.push(e.data);
      };
      appState.mediaRecorder.onstop = () => {
        const blob = new Blob(appState.recordedChunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `GoLive-${Date.now()}.webm`;
        a.click();
        URL.revokeObjectURL(url);
      };

      appState.mediaRecorder.start(1000);
      appState.isRecording = true;
      if (btn) {
        btn.textContent = '⏹️ Parar Gravação';
        btn.style.color = '#ef4444';
      }
      showToast('Gravando chamada com áudio...');
    } catch(err) {
      showToast('Erro ao gravar: ' + err.message);
    }
  }
}

// ==========================================
// CHAT & NOTIFICAÇÕES
// ==========================================
function addChatMessage({ sender, text, isSystem = false }) {
  const container = document.getElementById('chat-messages-area');
  if (!container) return;

  const item = document.createElement('div');
  item.className = isSystem ? 'chat-item system' : 'chat-item';
  const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  if (isSystem) {
    item.innerHTML = `<span class="chat-item-text">${escapeHtml(text)}</span>`;
  } else {
    item.innerHTML = `
      <div class="chat-item-meta">
        <span class="chat-item-sender">${escapeHtml(sender)}</span>
        <span>${time}</span>
      </div>
      <div class="chat-item-text">${escapeHtml(text)}</div>
    `;
  }

  container.appendChild(item);
  container.scrollTop = container.scrollHeight;
}

let toastTimeout = null;
function showToast(msg) {
  const toast = document.getElementById('toast-message');
  if (!toast) return;

  toast.textContent = msg;
  toast.classList.remove('hidden');

  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3500);
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}
