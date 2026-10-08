const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');
const { spawn } = require('child_process');
const helmet = require('helmet');
const compression = require('compression');
const { rateLimit } = require('express-rate-limit');

const app = express();
const server = http.createServer(app);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

const io = new Server(server, {
  cors: allowedOrigins.length ? { origin: allowedOrigins, methods: ['GET', 'POST'] } : undefined,
  maxHttpBufferSize: 1e6
});

// A Discloud encaminha sites exclusivamente para a porta 8080.
// Não usamos process.env.PORT para evitar que uma variável herdada do container
// mude a porta. O desenvolvimento local define GOLIVE_PORT=3000 pelo iniciar.bat.
const PORT = Number(process.env.GOLIVE_PORT) || 8080;
const ENABLE_TUNNEL = process.env.ENABLE_TUNNEL === 'true';
const MAX_ROOM_PARTICIPANTS = Math.max(2, Number(process.env.MAX_ROOM_PARTICIPANTS) || 8);
const ROOM_TTL_MS = Math.max(30_000, Number(process.env.ROOM_TTL_MS) || 300_000);

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      mediaSrc: ["'self'", 'blob:']
    }
  }
}));
app.use(compression());
app.use(rateLimit({ windowMs: 60_000, limit: 180, standardHeaders: 'draft-8', legacyHeaders: false }));

function getLocalNetworkIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

let publicTunnelUrl = null;
let cloudflaredChild = null;

function initCloudflareTunnel() {
  try {
    if (cloudflaredChild) {
      try { cloudflaredChild.kill(); } catch (e) {}
      cloudflaredChild = null;
    }

    let cloudflared;
    try {
      cloudflared = require('cloudflared');
    } catch (e) {
      console.warn('Túnel desativado: pacote "cloudflared" não instalado (npm i cloudflared).');
      return;
    }

    const child = spawn(cloudflared.bin, ['tunnel', '--url', `http://localhost:${PORT}`]);
    cloudflaredChild = child;

    const onData = (chunk) => {
      const text = chunk.toString();
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match && !publicTunnelUrl) {
        publicTunnelUrl = match[0];
        console.log(`\n======================================================`);
        console.log(`🌍 LINK PÚBLICO CLOUDFLARE (TESTE TEMPORÁRIO):`);
        console.log(`👉 ${publicTunnelUrl}`);
        console.log(`   (Seus amigos de qualquer lugar entram diretamente por este link!)`);
        console.log(`======================================================\n`);
      }
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    child.on('close', (code) => {
      if (publicTunnelUrl && publicTunnelUrl.includes('trycloudflare.com')) {
        publicTunnelUrl = null;
      }
      setTimeout(initCloudflareTunnel, 4000);
    });

    child.on('error', (err) => {
      console.warn('Cloudflared indisponível:', err.message);
    });
  } catch (err) {
    console.warn('Cloudflare spawn error:', err.message);
  }
}

function initTunnel() {
  initCloudflareTunnel();
}

// Servir arquivos estáticos
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
  setHeaders(res, filePath) {
    if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
  }
}));

// Estado em memória das salas ativas
// roomId -> { id, title, type: 'public' | 'private', pin, password, hostId, createdAt, participants: Map(socketId -> userData) }
const rooms = new Map();

// API de informações de rede para compartilhamento de link perfeito
app.get('/api/server-info', (req, res) => {
  const lanIp = getLocalNetworkIp();
  res.json({
    port: PORT,
    localIp: lanIp,
    localUrl: `http://localhost:${PORT}`,
    lanUrl: `http://${lanIp}:${PORT}`,
    tunnelUrl: publicTunnelUrl,
    bestShareUrl: process.env.PUBLIC_URL || publicTunnelUrl || `http://${lanIp}:${PORT}`,
    iceServers: buildIceServers()
  });
});

app.get('/healthz', (req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()), rooms: rooms.size });
});

function buildIceServers() {
  const servers = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];
  if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    servers.push({
      urls: process.env.TURN_URL.split(',').map(value => value.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  }
  return servers;
}

function cleanText(value, maxLength) {
  return String(value || '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, maxLength);
}

function cleanRoomId(value) {
  return cleanText(value, 64).toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
}

// Rota para salas diretas (ex: /room/meu-quarto)
app.get('/room/:id', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// API para listar salas públicas e métricas
app.get('/api/stats', (req, res) => {
  let totalUsers = 0;
  const publicRoomsList = [];

  for (const [roomId, room] of rooms.entries()) {
    const participantCount = room.participants.size;
    totalUsers += participantCount;

    if (room.type === 'public' && participantCount > 0) {
      publicRoomsList.push({
        id: roomId,
        title: room.title || roomId,
        type: room.type,
        pin: room.pin,
        participantCount,
        hasScreenShare: Array.from(room.participants.values()).some(p => p.isSharingScreen)
      });
    }
  }

  res.json({
    totalUsers,
    activeRooms: rooms.size,
    publicRooms: publicRoomsList
  });
});

// Socket.io Signaling
io.on('connection', (socket) => {
  let currentRoomId = null;
  const eventWindows = new Map();

  function allowEvent(name, limit, windowMs) {
    const now = Date.now();
    const state = eventWindows.get(name);
    if (!state || now - state.startedAt >= windowMs) {
      eventWindows.set(name, { startedAt: now, count: 1 });
      return true;
    }
    state.count += 1;
    return state.count <= limit;
  }

  socket.on('join-room', ({ roomId, user, roomType = 'public', roomTitle, pin, password } = {}) => {
    if (!allowEvent('join-room', 10, 60_000)) return;
    const normalizedId = cleanRoomId(roomId);
    if (!normalizedId) return socket.emit('room-error', { message: 'Nome de sala inválido.' });
    const displayTitle = cleanText(roomTitle || roomId, 80);

    // Se já estava em outra sala diferente, sai da anterior primeiro
    if (currentRoomId && currentRoomId !== normalizedId && rooms.has(currentRoomId)) {
      const oldRoom = rooms.get(currentRoomId);
      oldRoom.participants.delete(socket.id);
      socket.leave(currentRoomId);
      socket.to(currentRoomId).emit('user-left', { userId: socket.id, user });
    }

    let room = rooms.get(normalizedId);

    if (room && !room.participants.has(socket.id) && room.participants.size >= MAX_ROOM_PARTICIPANTS) {
      socket.emit('room-error', { message: `A sala atingiu o limite de ${MAX_ROOM_PARTICIPANTS} pessoas.` });
      return;
    }

    // Se a sala já existe e for privada, verifica a senha
    if (room && room.type === 'private' && room.password) {
      const inputPass = cleanText(password, 128);
      if (inputPass !== room.password) {
        socket.emit('room-password-required', {
          roomId: normalizedId,
          roomTitle: room.title,
          hasError: Boolean(password)
        });
        return;
      }
    }

    // Se não existe, cria a sala
    if (!room) {
      const roomPin = pin || Math.floor(100000 + Math.random() * 900000).toString();
      const safeType = roomType === 'private' ? 'private' : 'public';
      const roomPass = safeType === 'private' ? (cleanText(password, 128) || roomPin) : '';

      room = {
        id: normalizedId,
        title: displayTitle,
        type: safeType,
        pin: roomPin,
        password: roomPass,
        hostId: socket.id,
        createdAt: Date.now(),
        participants: new Map()
      };
      rooms.set(normalizedId, room);
    }

    currentRoomId = normalizedId;
    socket.join(normalizedId);

    // Verifica quem está transmitindo tela na sala atualmente
    let currentScreenSharerId = null;
    for (const [pId, pData] of room.participants.entries()) {
      if (pData.isSharingScreen) {
        currentScreenSharerId = pId;
        break;
      }
    }

    const userData = {
      id: socket.id,
      name: cleanText(user && user.name, 40) || `Convidado_${socket.id.substring(0, 4)}`,
      avatar: cleanText(user && user.avatar, 4) || 'P',
      isSharingScreen: false,
      isMuted: false,
      isDeafened: false,
      isHost: room.hostId === socket.id
    };

    room.participants.set(socket.id, userData);

    console.log(`👤 [Sala "${room.title}"] Usuário "${userData.name}" (${socket.id}) conectou. Total: ${room.participants.size}`);

    // Avisa os outros usuários da sala que alguém entrou
    socket.to(normalizedId).emit('user-joined', {
      user: userData,
      participantsCount: room.participants.size
    });

    // Envia os dados da sala para quem acabou de entrar
    const participantsArray = Array.from(room.participants.values());
    socket.emit('room-joined', {
      roomId: normalizedId,
      roomTitle: room.title,
      roomType: room.type,
      pin: room.pin,
      isHost: userData.isHost,
      participants: participantsArray,
      currentScreenSharerId
    });

    io.emit('stats-updated');
  });

  // Sinalização WebRTC ponto a ponto (Offers, Answers, ICE Candidates)
  socket.on('signal', ({ to, signalData, type = 'screen' } = {}) => {
    if (!allowEvent('signal', 500, 10_000)) return;
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    if (!room.participants.has(to) || !signalData || typeof signalData !== 'object') return;
    io.to(to).emit('signal', {
      from: socket.id,
      signalData,
      type
    });
  });

  // Solicitação de re-envio de stream de tela para novo participante
  socket.on('request-screen-stream', ({ sharerId } = {}) => {
    if (!allowEvent('request-screen-stream', 20, 10_000)) return;
    const room = currentRoomId && rooms.get(currentRoomId);
    if (room && room.participants.has(sharerId)) {
      console.log(`📡 Usuário ${socket.id} solicitou stream ativo do anfitrião ${sharerId}`);
      io.to(sharerId).emit('screen-stream-requested', {
        from: socket.id
      });
    }
  });

  // Mudança de estado da tela
  socket.on('screen-share-state', ({ isSharing } = {}) => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    const participant = room.participants.get(socket.id);
    if (participant) {
      participant.isSharingScreen = isSharing;
      io.to(currentRoomId).emit('participant-screen-updated', {
        userId: socket.id,
        userName: participant.name,
        isSharing
      });
    }
  });

  // Mudança de status de áudio/microfone
  socket.on('audio-state', ({ isMuted, isDeafened } = {}) => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    const participant = room.participants.get(socket.id);
    if (participant) {
      if (typeof isMuted === 'boolean') participant.isMuted = isMuted;
      if (typeof isDeafened === 'boolean') participant.isDeafened = isDeafened;
      socket.to(currentRoomId).emit('participant-audio-updated', {
        userId: socket.id,
        isMuted: participant.isMuted,
        isDeafened: participant.isDeafened
      });
    }
  });

  // Atualização de nome/perfil do usuário
  socket.on('update-profile', ({ name } = {}) => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const room = rooms.get(currentRoomId);
    const participant = room.participants.get(socket.id);
    const safeName = cleanText(name, 40);
    if (participant && safeName) {
      participant.name = safeName;
      io.to(currentRoomId).emit('participant-profile-updated', participant);
    }
  });

  // Mensagem de chat
  socket.on('send-chat', ({ text } = {}) => {
    if (!allowEvent('send-chat', 12, 10_000)) return;
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    const participant = room && room.participants.get(socket.id);
    const safeText = cleanText(text, 500);
    if (!participant || !safeText) return;
    const message = {
      id: `${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      sender: participant.name,
      senderId: socket.id,
      text: safeText,
      time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    };
    io.to(currentRoomId).emit('new-chat-message', message);
  });

  // Saída da sala ou desconexão
  const handleLeave = () => {
    if (!currentRoomId || !rooms.has(currentRoomId)) return;
    const leavingRoomId = currentRoomId;
    const room = rooms.get(leavingRoomId);
    const leavingUser = room.participants.get(socket.id);

    room.participants.delete(socket.id);
    socket.leave(leavingRoomId);

    if (room.hostId === socket.id && room.participants.size > 0) {
      const nextHostId = room.participants.keys().next().value;
      room.hostId = nextHostId;
      const newHost = room.participants.get(nextHostId);
      if (newHost) newHost.isHost = true;
      io.to(leavingRoomId).emit('host-changed', { newHostId: nextHostId });
    }

    if (room.participants.size === 0) {
      setTimeout(() => {
        if (rooms.has(leavingRoomId) && rooms.get(leavingRoomId).participants.size === 0) {
          rooms.delete(leavingRoomId);
          io.emit('stats-updated');
        }
      }, ROOM_TTL_MS);
    } else {
      io.to(leavingRoomId).emit('user-left', {
        userId: socket.id,
        user: leavingUser,
        participantsCount: room.participants.size
      });
    }

    io.emit('stats-updated');
    currentRoomId = null;
  };

  socket.on('leave-room', handleLeave);
  socket.on('disconnect', handleLeave);
});

server.listen(PORT, '0.0.0.0', () => {
  const lanIp = getLocalNetworkIp();
  console.log(`\n======================================================`);
  console.log(`🚀 GoLive WebRTC Screen Share rodando com sucesso!`);
  console.log(`📡 Local (Você):   http://localhost:${PORT}`);
  console.log(`🌐 Rede Wi-Fi:     http://${lanIp}:${PORT}`);
  console.log(`⚡ WebRTC P2P • Tela + áudio • Sem login`);
  console.log(`======================================================\n`);

  if (ENABLE_TUNNEL) initTunnel();
});

function shutdown() {
  if (cloudflaredChild) cloudflaredChild.kill();
  io.close(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
