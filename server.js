require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const User = require('./models/User');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    pingInterval: 10000,
    pingTimeout: 20000,
    maxHttpBufferSize: 1e6
});

app.use(express.json({ limit: '1mb' }));
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

// 환경변수 우선 적용 (인생온라인 DB와 분리된 kongmu_lounge DB 사용)
const MONGO_URI = process.env.MONGODB_URI || 'mongodb+srv://astrak0826_db_user:N9BZo8Kh2mcHsAKk@cluster0.coyo29h.mongodb.net/kongmu_lounge?retryWrites=true&w=majority';
const JWT_SECRET = process.env.JWT_SECRET || 'kongmu_3d_lounge_secret_2026';

mongoose.connect(MONGO_URI)
    .then(() => console.log('🎸 MongoDB Atlas 콩나물무침 3D 라운지 DB 연결 완료!'))
    .catch(err => console.error('❌ DB 연결 에러:', err));

const VALID_INSTRUMENTS = ['acoustic', 'electric', 'bass', 'classical', 'ukulele', 'listener'];
const VALID_CAMERA_MODES = ['third', 'first', 'quarter'];
const VALID_REACTIONS = ['clap', 'heart', 'note', 'fire', 'encore'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const SHIRT_PALETTE = ['#f59e0b', '#38bdf8', '#fb7185', '#34d399', '#a78bfa', '#f97316', '#e2e8f0'];

// ================= [3D 한강 공원 월드 경계 및 버스킹 무대 영역] =================
const WORLD_BOUNDS = {
    minX: -32,
    maxX: 32,
    minZ: -15.5, // 북쪽(-Z)은 한강 강변 산책로 & 강물
    maxZ: 24     // 남쪽(+Z)은 넓은 한강 잔디밭 & 돗자리 구역
};

// 중앙 강변 버스킹 무대 (중심 X=0, Z=-9.5)
const STAGE_ZONE = {
    cx: 0,
    cz: -9.5,
    halfW: 5.2,
    halfD: 3.6
};

function isInsideStage(x, z) {
    return (
        Math.abs(x - STAGE_ZONE.cx) <= STAGE_ZONE.halfW &&
        Math.abs(z - STAGE_ZONE.cz) <= STAGE_ZONE.halfD
    );
}

// ================= [비동기 논블로킹 DB 저장 큐] =================
const dirtyUserSaves = new Map();

function queueUserProfileSave(userId, profileObj) {
    if (!userId || !profileObj) return;
    dirtyUserSaves.set(String(userId), JSON.parse(JSON.stringify(profileObj)));
}

async function flushSingleUserSave(userId) {
    const key = String(userId);
    if (!dirtyUserSaves.has(key)) return;
    const snapshot = dirtyUserSaves.get(key);
    dirtyUserSaves.delete(key);
    try {
        await User.updateOne(
            { _id: key },
            { $set: { profile: snapshot, updatedAt: new Date() } }
        );
    } catch (err) {
        console.error('단일 유저 프로필 저장 오류:', err);
    }
}

setInterval(async () => {
    if (dirtyUserSaves.size === 0) return;
    const entries = Array.from(dirtyUserSaves.entries());
    dirtyUserSaves.clear();
    for (const [uid, profileData] of entries) {
        try {
            await User.updateOne(
                { _id: uid },
                { $set: { profile: profileData, updatedAt: new Date() } }
            );
        } catch (err) {
            console.error('비동기 배치 프로필 저장 오류:', err);
        }
    }
}, 2500);

function normalizeProfile(raw) {
    const p = (raw && typeof raw === 'object') ? raw : {};
    const av = (p.avatar && typeof p.avatar === 'object') ? p.avatar : {};
    const pr = (p.prefs && typeof p.prefs === 'object') ? p.prefs : {};

    return {
        instrument: VALID_INSTRUMENTS.includes(p.instrument) ? p.instrument : 'acoustic',
        bio: typeof p.bio === 'string' ? p.bio.trim().slice(0, 60) : '',
        avatar: {
            shirtColor: HEX_COLOR_RE.test(av.shirtColor || '') ? av.shirtColor : '#f59e0b',
            pantsColor: HEX_COLOR_RE.test(av.pantsColor || '') ? av.pantsColor : '#334155',
            hairColor: HEX_COLOR_RE.test(av.hairColor || '') ? av.hairColor : '#1e1b18',
            skinColor: HEX_COLOR_RE.test(av.skinColor || '') ? av.skinColor : '#f4cba4',
            modelKey: typeof av.modelKey === 'string' && av.modelKey.trim() ? av.modelKey.trim().slice(0, 32) : 'default'
        },
        prefs: {
            muteOthersInPerf: Boolean(pr.muteOthersInPerf),
            cameraMode: VALID_CAMERA_MODES.includes(pr.cameraMode) ? pr.cameraMode : 'third'
        }
    };
}

// ================= [계정 및 인증 API] =================
app.post('/api/register', async (req, res) => {
    try {
        const { username, password, nickname, instrument, securityQuestion, securityAnswer } = req.body;
        if (!username || !password || !nickname || !securityAnswer) {
            return res.status(400).json({ message: '모든 항목(보안 질문 답변 포함)을 입력해주세요.' });
        }

        const cleanUsername = String(username).trim();
        const cleanNickname = String(nickname).trim().slice(0, 12);
        const cleanAnswer = String(securityAnswer).trim().toLowerCase();

        if (cleanUsername.length < 3 || cleanUsername.length > 20) {
            return res.status(400).json({ message: '아이디는 3~20자로 입력해주세요.' });
        }
        if (String(password).length < 4) {
            return res.status(400).json({ message: '비밀번호는 4자리 이상이어야 합니다.' });
        }

        const exists = await User.findOne({ username: cleanUsername });
        if (exists) {
            return res.status(400).json({ message: '이미 존재하는 아이디입니다.' });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(String(password), salt);
        const pickedShirt = SHIRT_PALETTE[Math.floor(Math.random() * SHIRT_PALETTE.length)];

        const user = new User({
            username: cleanUsername,
            password: hashedPassword,
            nickname: cleanNickname,
            securityQuestion: securityQuestion || '내가 가장 좋아하는 곡이나 아티스트는?',
            securityAnswer: cleanAnswer,
            profile: normalizeProfile({
                instrument: VALID_INSTRUMENTS.includes(instrument) ? instrument : 'acoustic',
                avatar: { shirtColor: pickedShirt }
            })
        });

        await user.save();
        res.status(201).json({ message: '가입 완료! 로그인해서 한강 라운지로 입장해보세요.' });
    } catch (err) {
        console.error('회원가입 오류:', err);
        res.status(500).json({ message: '회원가입 처리 중 오류가 발생했습니다.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await User.findOne({ username: String(username || '').trim() });
        if (!user) {
            return res.status(400).json({ message: '아이디 또는 비밀번호가 일치하지 않습니다.' });
        }

        const isMatch = await bcrypt.compare(String(password || ''), user.password);
        if (!isMatch) {
            return res.status(400).json({ message: '아이디 또는 비밀번호가 일치하지 않습니다.' });
        }

        user.profile = normalizeProfile(user.profile);
        user.markModified('profile');
        await user.save();

        const token = jwt.sign(
            { userId: user._id, username: user.username, nickname: user.nickname },
            JWT_SECRET,
            { expiresIn: '14d' }
        );

        res.json({
            token,
            user: {
                nickname: user.nickname,
                profile: user.profile
            }
        });
    } catch (err) {
        console.error('로그인 오류:', err);
        res.status(500).json({ message: '로그인 처리 중 오류가 발생했습니다.' });
    }
});

app.post('/api/find-id', async (req, res) => {
    try {
        const { nickname, securityAnswer } = req.body;
        if (!nickname || !securityAnswer) {
            return res.status(400).json({ message: '닉네임과 보안 답변을 모두 입력해주세요.' });
        }

        const user = await User.findOne({
            nickname: String(nickname).trim(),
            securityAnswer: String(securityAnswer).trim().toLowerCase()
        });

        if (!user) {
            return res.status(404).json({ message: '일치하는 계정 정보를 찾을 수 없습니다.' });
        }

        res.json({ username: user.username });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: '아이디 찾기 처리 중 오류가 발생했습니다.' });
    }
});

app.post('/api/reset-password', async (req, res) => {
    try {
        const { username, securityAnswer, newPassword } = req.body;
        if (!username || !securityAnswer || !newPassword) {
            return res.status(400).json({ message: '모든 항목을 입력해주세요.' });
        }
        if (String(newPassword).length < 4) {
            return res.status(400).json({ message: '새 비밀번호는 4자리 이상이어야 합니다.' });
        }

        const user = await User.findOne({
            username: String(username).trim(),
            securityAnswer: String(securityAnswer).trim().toLowerCase()
        });

        if (!user) {
            return res.status(404).json({ message: '아이디 또는 보안 답변이 일치하지 않습니다.' });
        }

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(String(newPassword), salt);
        await user.save();

        res.json({ message: '비밀번호가 성공적으로 변경되었습니다! 새 비밀번호로 로그인해주세요.' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: '비밀번호 재설정 중 오류가 발생했습니다.' });
    }
});

app.post('/api/user/delete', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ message: '아이디와 비밀번호를 모두 입력해주세요.' });
        }

        const user = await User.findOne({ username: String(username).trim() });
        if (!user) {
            return res.status(404).json({ message: '계정을 찾을 수 없습니다.' });
        }

        const isMatch = await bcrypt.compare(String(password), user.password);
        if (!isMatch) {
            return res.status(401).json({ message: '비밀번호가 일치하지 않아 삭제할 수 없습니다.' });
        }

        dirtyUserSaves.delete(String(user._id));
        await User.deleteOne({ _id: user._id });
        res.json({ success: true, message: '계정이 영구 삭제되었습니다.' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: '계정 삭제 처리 중 오류가 발생했습니다.' });
    }
});

// ================= [실시간 한강 3D 라운지 & WebRTC 시그널링] =================
const players = {};
const playerChatTimers = new Map();

// 버스킹 무대 전광판 (지금 연주 중인 곡 / 모임 공지)
let stageBoard = {
    title: '🎸 콩나물무침 한강 오픈마이크',
    subtitle: '누구나 무대에 올라 연주하거나 돗자리에서 감상해보세요!',
    updatedBy: '시스템',
    updatedAt: Date.now()
};

io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('인증 토큰이 필요합니다.'));
    try {
        socket.decodedUser = jwt.verify(token, JWT_SECRET);
        next();
    } catch (err) {
        next(new Error('로그인 세션이 만료되었습니다. 다시 로그인해주세요.'));
    }
});

io.on('connection', async (socket) => {
    const { userId, nickname } = socket.decodedUser;

    // 동일 계정 중복 접속 정리
    for (const sid in players) {
        if (String(players[sid].userId) === String(userId)) {
            await flushSingleUserSave(userId);
            delete players[sid];
            io.emit('playerLeft', sid);
            const oldSock = io.sockets.sockets.get(sid);
            if (oldSock) oldSock.disconnect(true);
        }
    }

    const dbUser = await User.findById(userId).lean();
    const profile = normalizeProfile(dbUser ? dbUser.profile : null);

    // 한강 잔디밭 중앙 부근 스폰 (무대 방향인 -Z를 바라봄)
    const spawnX = Number(((Math.random() - 0.5) * 14).toFixed(2));
    const spawnZ = Number((2.5 + Math.random() * 8).toFixed(2));

    players[socket.id] = {
        id: socket.id,
        userId: String(userId),
        name: nickname,
        x: spawnX,
        y: 0,
        z: spawnZ,
        rotY: Math.PI,
        isMoving: false,
        isSitting: false,
        onStage: isInsideStage(spawnX, spawnZ),
        micOn: false,
        perfMode: false,
        chatText: '',
        profile
    };

    socket.emit('init', {
        myId: socket.id,
        worldBounds: WORLD_BOUNDS,
        stageZone: STAGE_ZONE,
        stageBoard,
        players
    });

    socket.broadcast.emit('playerJoined', players[socket.id]);

    // 1) 3D 이동 및 앉기 상태 동기화
    socket.on('move', (payload) => {
        const p = players[socket.id];
        if (!p || !payload) return;

        const nx = Number(payload.x);
        const nz = Number(payload.z);
        const ny = Number(payload.y || 0);
        const rotY = Number(payload.rotY || 0);

        if (!Number.isFinite(nx) || !Number.isFinite(nz) || !Number.isFinite(rotY)) return;

        p.x = Math.max(WORLD_BOUNDS.minX, Math.min(WORLD_BOUNDS.maxX, Number(nx.toFixed(3))));
        p.y = Math.max(0, Math.min(3, Number(ny.toFixed(3))));
        p.z = Math.max(WORLD_BOUNDS.minZ, Math.min(WORLD_BOUNDS.maxZ, Number(nz.toFixed(3))));
        p.rotY = Number(rotY.toFixed(3));
        p.isMoving = Boolean(payload.isMoving);
        p.isSitting = Boolean(payload.isSitting);
        p.onStage = isInsideStage(p.x, p.z);

        socket.broadcast.emit('playerMoved', {
            id: socket.id,
            x: p.x,
            y: p.y,
            z: p.z,
            rotY: p.rotY,
            isMoving: p.isMoving,
            isSitting: p.isSitting,
            onStage: p.onStage
        });
    });

    // 2) MIC ON/OFF 및 악기 연주모드 상태 동기화
    socket.on('audioState', (payload) => {
        const p = players[socket.id];
        if (!p || !payload) return;

        p.micOn = Boolean(payload.micOn);
        p.perfMode = Boolean(payload.perfMode);

        io.emit('playerAudioState', {
            id: socket.id,
            micOn: p.micOn,
            perfMode: p.perfMode
        });
    });

    // 3) 프로필(악기/청취자 포지션, 소개, 아바타 색상, 개인 설정) 변경
    socket.on('updateProfile', (payload, callback) => {
        const p = players[socket.id];
        if (!p || !payload) return callback && callback({ success: false, message: '잘못된 요청입니다.' });

        const cur = p.profile;
        if (payload.instrument && VALID_INSTRUMENTS.includes(payload.instrument)) {
            cur.instrument = payload.instrument;
        }
        if (typeof payload.bio === 'string') {
            cur.bio = payload.bio.trim().slice(0, 60);
        }
        if (payload.avatar && typeof payload.avatar === 'object') {
            if (HEX_COLOR_RE.test(payload.avatar.shirtColor || '')) cur.avatar.shirtColor = payload.avatar.shirtColor;
            if (HEX_COLOR_RE.test(payload.avatar.pantsColor || '')) cur.avatar.pantsColor = payload.avatar.pantsColor;
            if (HEX_COLOR_RE.test(payload.avatar.hairColor || '')) cur.avatar.hairColor = payload.avatar.hairColor;
            if (HEX_COLOR_RE.test(payload.avatar.skinColor || '')) cur.avatar.skinColor = payload.avatar.skinColor;
            if (typeof payload.avatar.modelKey === 'string' && payload.avatar.modelKey.trim()) {
                cur.avatar.modelKey = payload.avatar.modelKey.trim().slice(0, 32);
            }
        }
        if (payload.prefs && typeof payload.prefs === 'object') {
            if (typeof payload.prefs.muteOthersInPerf === 'boolean') {
                cur.prefs.muteOthersInPerf = payload.prefs.muteOthersInPerf;
            }
            if (VALID_CAMERA_MODES.includes(payload.prefs.cameraMode)) {
                cur.prefs.cameraMode = payload.prefs.cameraMode;
            }
        }

        queueUserProfileSave(p.userId, cur);
        io.emit('playerProfileUpdated', { id: socket.id, profile: cur });

        if (callback) callback({ success: true, profile: cur });
    });

    // 4) 텍스트 채팅 및 3D 머리 위 말풍선
    socket.on('sendChat', (message) => {
        const p = players[socket.id];
        if (!p) return;
        const cleanMsg = String(message || '').trim().slice(0, 60);
        if (!cleanMsg) return;

        p.chatText = cleanMsg;
        io.emit('playerChat', { id: socket.id, name: p.name, message: cleanMsg });

        if (playerChatTimers.has(socket.id)) {
            clearTimeout(playerChatTimers.get(socket.id));
        }
        const timer = setTimeout(() => {
            if (players[socket.id]) {
                players[socket.id].chatText = '';
                io.emit('playerChatClear', { id: socket.id });
            }
            playerChatTimers.delete(socket.id);
        }, 5000);
        playerChatTimers.set(socket.id, timer);
    });

    // 5) 관객 실시간 리액션 (박수·하트·음표·불꽃·앵콜)
    socket.on('reaction', (type) => {
        const p = players[socket.id];
        if (!p) return;
        const cleanType = VALID_REACTIONS.includes(type) ? type : 'clap';
        io.emit('playerReaction', {
            id: socket.id,
            name: p.name,
            type: cleanType
        });
    });

    // 6) 한강 버스킹 무대 전광판(곡 제목 / 신청곡 공지) 변경
    socket.on('updateStageBoard', (payload, callback) => {
        const p = players[socket.id];
        if (!p || !payload) return callback && callback({ success: false });

        const title = String(payload.title || '').trim().slice(0, 40);
        const subtitle = String(payload.subtitle || '').trim().slice(0, 70);
        if (!title) {
            return callback && callback({ success: false, message: '전광판 제목을 입력해주세요.' });
        }

        stageBoard = {
            title,
            subtitle: subtitle || `작성자: ${p.name}`,
            updatedBy: p.name,
            updatedAt: Date.now()
        };

        io.emit('stageBoardUpdated', stageBoard);
        if (callback) callback({ success: true, stageBoard });
    });

    // 7) WebRTC 초고음질 오디오 P2P 시그널링 릴레이
    socket.on('webrtc:offer', ({ targetId, sdp }) => {
        if (!targetId || !sdp || !players[targetId]) return;
        io.to(targetId).emit('webrtc:offer', { fromId: socket.id, sdp });
    });

    socket.on('webrtc:answer', ({ targetId, sdp }) => {
        if (!targetId || !sdp || !players[targetId]) return;
        io.to(targetId).emit('webrtc:answer', { fromId: socket.id, sdp });
    });

    socket.on('webrtc:ice-candidate', ({ targetId, candidate }) => {
        if (!targetId || !candidate || !players[targetId]) return;
        io.to(targetId).emit('webrtc:ice-candidate', { fromId: socket.id, candidate });
    });

    // 8) 접속 종료 정리
    socket.on('disconnect', async () => {
        if (playerChatTimers.has(socket.id)) {
            clearTimeout(playerChatTimers.get(socket.id));
            playerChatTimers.delete(socket.id);
        }
        const p = players[socket.id];
        if (p) {
            await flushSingleUserSave(p.userId);
            delete players[socket.id];
            io.emit('playerLeft', socket.id);
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`🌊 콩나물무침 3D 한강 라운지 서버 가동 중: 포트 ${PORT}`);
});