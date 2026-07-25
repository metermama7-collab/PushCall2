const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"],
        credentials: true
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling'],
    allowEIO3: true
});

const PORT = 3000;
const JWT_SECRET = 'pushcall_secret_key_2024_super_secure';

// Middleware
app.use(cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    credentials: true
}));
app.use(express.json());
app.use(express.static(__dirname)); // ← Теперь статика из корня

// Хранилище данных
const users = {};
const friends = {};
const callRequests = {};
const activeCalls = {};
const userSockets = {};
const userRooms = {};
const pendingCalls = {};

// Middleware для проверки токена
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ error: 'Требуется авторизация' });
    }
    
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({ error: 'Недействительный токен' });
        }
        req.user = user;
        next();
    });
};

// Регистрация
app.post('/api/register', async (req, res) => {
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.status(400).json({ error: 'Все поля обязательны' });
    }
    
    if (username.length < 3) {
        return res.status(400).json({ error: 'Имя пользователя должно быть минимум 3 символа' });
    }
    
    if (password.length < 4) {
        return res.status(400).json({ error: 'Пароль должен быть минимум 4 символа' });
    }
    
    if (users[username]) {
        return res.status(400).json({ error: 'Пользователь уже существует' });
    }
    
    const hashedPassword = await bcrypt.hash(password, 10);
    users[username] = { username, password: hashedPassword, created: Date.now() };
    friends[username] = [];
    
    res.json({ success: true, message: 'Регистрация успешна' });
});

// Вход
app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    
    if (!users[username]) {
        return res.status(401).json({ error: 'Пользователь не найден' });
    }
    
    const isValid = await bcrypt.compare(password, users[username].password);
    if (!isValid) {
        return res.status(401).json({ error: 'Неверный пароль' });
    }
    
    const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, username });
});

// Получить список друзей
app.get('/api/friends/:username', authenticateToken, (req, res) => {
    const { username } = req.params;
    
    if (username !== req.user.username) {
        return res.status(403).json({ error: 'Доступ запрещен' });
    }
    
    if (!friends[username]) {
        return res.json([]);
    }
    res.json(friends[username]);
});

// Получить статус пользователя
app.get('/api/user/status/:username', (req, res) => {
    const { username } = req.params;
    const isOnline = !!userSockets[username];
    res.json({ username, online: isOnline });
});

// Корневой путь - отдаем index.html
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Socket.IO
io.on('connection', (socket) => {
    console.log(`🔌 Новое соединение: ${socket.id}`);
    let currentUser = null;
    let reconnectAttempts = 0;
    
    // Авторизация
    socket.on('authenticate', (token) => {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            currentUser = decoded.username;
            
            if (userSockets[currentUser]) {
                const oldSocket = userSockets[currentUser];
                if (oldSocket !== socket.id) {
                    io.to(oldSocket).emit('force_disconnect', 'Новое соединение');
                    io.sockets.sockets.get(oldSocket)?.disconnect(true);
                }
            }
            
            userSockets[currentUser] = socket.id;
            socket.userData = { username: currentUser };
            
            console.log(`✅ Пользователь ${currentUser} авторизован (${socket.id})`);
            
            const friendList = friends[currentUser] || [];
            socket.emit('friends_list', friendList);
            
            friendList.forEach(friend => {
                if (userSockets[friend]) {
                    io.to(userSockets[friend]).emit('user_online', currentUser);
                }
            });
            
            if (pendingCalls[currentUser]) {
                const callData = pendingCalls[currentUser];
                socket.emit('incoming_call', {
                    from: callData.from,
                    timestamp: callData.timestamp
                });
                delete pendingCalls[currentUser];
            }
            
        } catch (err) {
            console.error('❌ Ошибка авторизации:', err.message);
            socket.emit('auth_error', 'Ошибка авторизации');
        }
    });
    
    // Добавление в друзья
    socket.on('add_friend', (friendUsername) => {
        if (!currentUser) {
            socket.emit('error', 'Не авторизован');
            return;
        }
        
        if (!users[friendUsername]) {
            socket.emit('error', 'Пользователь не найден');
            return;
        }
        
        if (currentUser === friendUsername) {
            socket.emit('error', 'Нельзя добавить себя в друзья');
            return;
        }
        
        if (friends[currentUser] && friends[currentUser].includes(friendUsername)) {
            socket.emit('error', 'Этот пользователь уже в друзьях');
            return;
        }
        
        if (!friends[currentUser]) friends[currentUser] = [];
        friends[currentUser].push(friendUsername);
        
        if (!friends[friendUsername]) friends[friendUsername] = [];
        if (!friends[friendUsername].includes(currentUser)) {
            friends[friendUsername].push(currentUser);
        }
        
        const currentUserFriends = friends[currentUser] || [];
        socket.emit('friends_list', currentUserFriends);
        
        if (userSockets[friendUsername]) {
            io.to(userSockets[friendUsername]).emit('friends_list', friends[friendUsername]);
            io.to(userSockets[friendUsername]).emit('friend_request', currentUser);
        }
        
        socket.emit('friend_added', friendUsername);
    });
    
    // Запрос на звонок
    socket.on('call_request', (targetUser) => {
        if (!currentUser) {
            socket.emit('error', 'Не авторизован');
            return;
        }
        
        if (!users[targetUser]) {
            socket.emit('error', 'Пользователь не найден');
            return;
        }
        
        if (!userSockets[targetUser]) {
            socket.emit('error', 'Пользователь не в сети');
            return;
        }
        
        pendingCalls[targetUser] = {
            from: currentUser,
            timestamp: Date.now()
        };
        
        io.to(userSockets[targetUser]).emit('incoming_call', {
            from: currentUser,
            timestamp: Date.now()
        });
        
        setTimeout(() => {
            if (pendingCalls[targetUser] && pendingCalls[targetUser].from === currentUser) {
                delete pendingCalls[targetUser];
                socket.emit('call_timeout', 'Звонок не был принят');
            }
        }, 30000);
    });
    
    // Ответ на звонок
    socket.on('call_response', (data) => {
        if (!currentUser) return;
        
        const { response, caller } = data;
        
        if (!pendingCalls[currentUser] || pendingCalls[currentUser].from !== caller) {
            socket.emit('error', 'Звонок уже завершен');
            return;
        }
        
        if (response === 'accept') {
            const roomId = `call_${caller}_${currentUser}_${Date.now()}`;
            
            activeCalls[roomId] = {
                caller,
                callee: currentUser,
                started: Date.now()
            };
            
            socket.join(roomId);
            if (userSockets[caller]) {
                io.to(userSockets[caller]).emit('call_accepted', roomId);
                io.to(userSockets[caller]).socketsJoin(roomId);
            }
            socket.emit('call_connected', roomId);
            
            delete pendingCalls[currentUser];
            
            console.log(`📞 Звонок начат: ${caller} -> ${currentUser} (${roomId})`);
        } else {
            if (userSockets[caller]) {
                io.to(userSockets[caller]).emit('call_rejected');
            }
            delete pendingCalls[currentUser];
        }
    });
    
    // WebRTC сигналинг
    socket.on('webrtc_offer', (data) => {
        const { roomId, offer } = data;
        const room = io.sockets.adapter.rooms.get(roomId);
        if (room) {
            room.forEach(socketId => {
                if (socketId !== socket.id) {
                    io.to(socketId).emit('webrtc_offer', { offer, from: socket.id });
                }
            });
        }
    });
    
    socket.on('webrtc_answer', (data) => {
        const { roomId, answer } = data;
        const room = io.sockets.adapter.rooms.get(roomId);
        if (room) {
            room.forEach(socketId => {
                if (socketId !== socket.id) {
                    io.to(socketId).emit('webrtc_answer', { answer, from: socket.id });
                }
            });
        }
    });
    
    socket.on('webrtc_ice_candidate', (data) => {
        const { roomId, candidate } = data;
        const room = io.sockets.adapter.rooms.get(roomId);
        if (room) {
            room.forEach(socketId => {
                if (socketId !== socket.id) {
                    io.to(socketId).emit('webrtc_ice_candidate', { candidate, from: socket.id });
                }
            });
        }
    });
    
    // Завершение звонка
    socket.on('end_call', (roomId) => {
        if (roomId && activeCalls[roomId]) {
            const room = io.sockets.adapter.rooms.get(roomId);
            if (room) {
                room.forEach(socketId => {
                    io.to(socketId).emit('call_ended');
                    io.sockets.sockets.get(socketId)?.leave(roomId);
                });
            }
            delete activeCalls[roomId];
            console.log(`📴 Звонок завершен: ${roomId}`);
        }
        
        for (let [key, value] of Object.entries(pendingCalls)) {
            if (value.from === currentUser || key === currentUser) {
                delete pendingCalls[key];
            }
        }
    });
    
    // Пинг
    socket.on('ping', () => {
        socket.emit('pong', { timestamp: Date.now() });
    });
    
    // Отключение
    socket.on('disconnect', (reason) => {
        console.log(`🔌 Отключение: ${socket.id} (${reason})`);
        
        if (currentUser) {
            if (friends[currentUser]) {
                friends[currentUser].forEach(friend => {
                    if (userSockets[friend] && userSockets[friend] !== socket.id) {
                        io.to(userSockets[friend]).emit('user_offline', currentUser);
                    }
                });
            }
            
            if (userSockets[currentUser] === socket.id) {
                delete userSockets[currentUser];
            }
            
            for (let [roomId, call] of Object.entries(activeCalls)) {
                if (call.caller === currentUser || call.callee === currentUser) {
                    const room = io.sockets.adapter.rooms.get(roomId);
                    if (room) {
                        room.forEach(socketId => {
                            io.to(socketId).emit('call_ended');
                            io.sockets.sockets.get(socketId)?.leave(roomId);
                        });
                    }
                    delete activeCalls[roomId];
                }
            }
        }
    });
});

// Очистка старых данных
setInterval(() => {
    const now = Date.now();
    for (let [key, value] of Object.entries(pendingCalls)) {
        if (now - value.timestamp > 120000) {
            delete pendingCalls[key];
        }
    }
}, 60000);

server.listen(PORT, '0.0.0.0', () => {
    console.log('🚀 PushCall сервер запущен на http://localhost:' + PORT);
    console.log('📱 Откройте браузер и перейдите по адресу выше');
    console.log(`🔌 WebSocket сервер готов к работе`);
    console.log(`📁 index.html находится в корневой папке`);
});