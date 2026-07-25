const socket = io('http://localhost:3000', {
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
    transports: ['websocket', 'polling']
});

let currentUser = null;
let token = null;
let selectedFriend = null;
let currentRoom = null;
let localStream = null;
let remoteStream = null;
let peerConnection = null;
let isCallActive = false;
let isInitiator = false;
let reconnectTimer = null;
let pingInterval = null;

// DOM элементы
const authScreen = document.getElementById('auth-screen');
const mainScreen = document.getElementById('main-screen');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const loginUsername = document.getElementById('login-username');
const loginPassword = document.getElementById('login-password');
const registerUsername = document.getElementById('register-username');
const registerPassword = document.getElementById('register-password');
const authError = document.getElementById('auth-error');
const currentUsername = document.getElementById('current-username');
const friendsContainer = document.getElementById('friends-container');
const searchInput = document.getElementById('search-friend');
const addFriendBtn = document.getElementById('add-friend-btn');
const callBtn = document.getElementById('call-btn');
const endCallBtn = document.getElementById('end-call-btn');
const callStatusText = document.getElementById('call-status-text');
const callTitle = document.getElementById('call-title');
const logoutBtn = document.getElementById('logout-btn');
const inputDevice = document.getElementById('input-device');
const outputDevice = document.getElementById('output-device');
const noiseSuppression = document.getElementById('noise-suppression');
const callNotification = document.getElementById('call-notification');
const notificationText = document.getElementById('notification-text');
const acceptCallBtn = document.getElementById('accept-call');
const rejectCallBtn = document.getElementById('reject-call');

// Проверка сохраненной сессии
document.addEventListener('DOMContentLoaded', async () => {
    const savedToken = localStorage.getItem('pushcall_token');
    const savedUser = localStorage.getItem('pushcall_user');
    
    if (savedToken && savedUser) {
        token = savedToken;
        currentUser = savedUser;
        currentUsername.textContent = currentUser;
        showMainScreen();
        await reconnectToServer();
    }
});

// Подключение к серверу
async function reconnectToServer() {
    if (!socket.connected) {
        socket.connect();
    }
    
    // Ждем подключения
    await new Promise((resolve) => {
        if (socket.connected) {
            resolve();
        } else {
            socket.once('connect', resolve);
        }
    });
    
    socket.emit('authenticate', token);
    await loadFriends();
    initializeDevices();
    startPing();
}

// Пинг для поддержания соединения
function startPing() {
    if (pingInterval) clearInterval(pingInterval);
    pingInterval = setInterval(() => {
        if (socket.connected) {
            socket.emit('ping');
        }
    }, 30000);
}

// Авторизация
loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.textContent = '';
    
    const username = loginUsername.value.trim();
    const password = loginPassword.value.trim();
    
    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        
        const data = await response.json();
        if (data.success) {
            token = data.token;
            currentUser = data.username;
            currentUsername.textContent = currentUser;
            
            localStorage.setItem('pushcall_token', token);
            localStorage.setItem('pushcall_user', currentUser);
            
            showMainScreen();
            await reconnectToServer();
            
            loginUsername.value = '';
            loginPassword.value = '';
        } else {
            authError.textContent = data.error || 'Ошибка входа';
        }
    } catch (error) {
        authError.textContent = '❌ Ошибка соединения с сервером';
        console.error('Login error:', error);
    }
});

registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.textContent = '';
    
    const username = registerUsername.value.trim();
    const password = registerPassword.value.trim();
    
    try {
        const response = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        
        const data = await response.json();
        if (data.success) {
            loginUsername.value = username;
            loginPassword.value = password;
            authError.textContent = '✅ Регистрация успешна! Войдите в аккаунт';
            authError.style.color = '#00b894';
            setTimeout(() => {
                authError.style.color = '#e17055';
            }, 3000);
            registerUsername.value = '';
            registerPassword.value = '';
            
            // Автоматический вход
            loginForm.dispatchEvent(new Event('submit'));
        } else {
            authError.textContent = data.error || 'Ошибка регистрации';
        }
    } catch (error) {
        authError.textContent = '❌ Ошибка соединения с сервером';
        console.error('Register error:', error);
    }
});

// Выход
logoutBtn.addEventListener('click', () => {
    if (isCallActive) endCall();
    currentUser = null;
    token = null;
    selectedFriend = null;
    isInitiator = false;
    
    localStorage.removeItem('pushcall_token');
    localStorage.removeItem('pushcall_user');
    
    if (pingInterval) clearInterval(pingInterval);
    
    showAuthScreen();
    socket.disconnect();
});

// Показ экранов
function showMainScreen() {
    authScreen.classList.remove('active');
    mainScreen.classList.add('active');
}

function showAuthScreen() {
    mainScreen.classList.remove('active');
    authScreen.classList.add('active');
}

// Загрузка друзей
async function loadFriends() {
    try {
        const response = await fetch(`/api/friends/${currentUser}`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        
        if (response.status === 401) {
            handleAuthError();
            return;
        }
        
        const data = await response.json();
        renderFriends(data);
    } catch (error) {
        console.error('Ошибка загрузки друзей:', error);
        if (!socket.connected) {
            showNotification('🔄 Переподключение...', 'warning');
            setTimeout(() => reconnectToServer(), 2000);
        }
    }
}

function renderFriends(friends) {
    friendsContainer.innerHTML = '';
    if (!friends || friends.length === 0) {
        friendsContainer.innerHTML = '<div class="friend-item" style="color: var(--text-secondary); cursor: default;">👥 Нет друзей</div>';
        return;
    }
    
    friends.forEach(friend => {
        const div = document.createElement('div');
        div.className = 'friend-item';
        div.dataset.username = friend;
        const isOnline = socket.connected;
        div.innerHTML = `
            <div class="avatar">👤</div>
            <div>
                <div class="name">${friend}</div>
                <div class="online-status ${isOnline ? 'online' : ''}">${isOnline ? '🟢 Онлайн' : '⚪ Офлайн'}</div>
            </div>
        `;
        div.addEventListener('click', () => selectFriend(friend));
        friendsContainer.appendChild(div);
    });
}

// Выбор друга
function selectFriend(username) {
    selectedFriend = username;
    document.querySelectorAll('.friend-item').forEach(el => {
        el.classList.toggle('selected', el.dataset.username === username);
    });
    callBtn.disabled = false;
    callTitle.textContent = `📞 Звонок: ${username}`;
    callStatusText.textContent = `Выбран: ${username}`;
}

// Поиск друзей
searchInput.addEventListener('input', () => {
    const query = searchInput.value.toLowerCase();
    document.querySelectorAll('.friend-item').forEach(el => {
        const name = el.dataset.username.toLowerCase();
        el.style.display = name.includes(query) ? 'flex' : 'none';
    });
});

// Добавление друга
addFriendBtn.addEventListener('click', () => {
    const friend = searchInput.value.trim();
    if (!friend) return;
    if (friend === currentUser) {
        showNotification('❌ Нельзя добавить себя в друзья', 'error');
        return;
    }
    socket.emit('add_friend', friend);
    searchInput.value = '';
});

// Звонок
callBtn.addEventListener('click', startCall);

async function startCall() {
    if (!selectedFriend) return;
    if (isCallActive) return;
    if (!socket.connected) {
        showNotification('❌ Нет соединения с сервером', 'error');
        return;
    }
    
    try {
        isInitiator = true;
        
        // Получаем медиа-поток
        localStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: noiseSuppression.checked,
                autoGainControl: true,
                channelCount: 1
            }
        });
        
        // Отправляем запрос на звонок
        socket.emit('call_request', selectedFriend);
        callStatusText.textContent = `📞 Звонок ${selectedFriend}...`;
        callBtn.disabled = true;
        callBtn.style.display = 'none';
        endCallBtn.style.display = 'flex';
        isCallActive = true;
        
        showNotification(`📞 Звоним ${selectedFriend}...`, 'info');
        
    } catch (error) {
        console.error('Ошибка доступа к микрофону:', error);
        showNotification('❌ Нет доступа к микрофону', 'error');
        callBtn.disabled = false;
        isInitiator = false;
    }
}

// Завершение звонка
endCallBtn.addEventListener('click', endCall);

function endCall() {
    if (currentRoom) {
        socket.emit('end_call', currentRoom);
    }
    
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }
    
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }
    
    if (remoteStream) {
        remoteStream.getTracks().forEach(track => track.stop());
        remoteStream = null;
    }
    
    currentRoom = null;
    isCallActive = false;
    isInitiator = false;
    callBtn.style.display = 'flex';
    callBtn.disabled = false;
    endCallBtn.style.display = 'none';
    callStatusText.textContent = selectedFriend ? `Выбран: ${selectedFriend}` : 'Готов к звонку';
    callTitle.textContent = selectedFriend ? `📞 Звонок: ${selectedFriend}` : 'Выберите друга для звонка';
    callNotification.style.display = 'none';
}

// Сокет события
socket.on('friends_list', (friends) => {
    renderFriends(friends);
});

socket.on('friend_added', (friend) => {
    loadFriends();
    showNotification(`✅ ${friend} добавлен в друзья!`, 'success');
});

socket.on('friend_request', (from) => {
    showNotification(`👤 ${from} добавил вас в друзья!`, 'info');
    loadFriends();
});

socket.on('user_online', (username) => {
    document.querySelectorAll('.friend-item').forEach(el => {
        if (el.dataset.username === username) {
            const status = el.querySelector('.online-status');
            if (status) {
                status.textContent = '🟢 Онлайн';
                status.className = 'online-status online';
            }
        }
    });
});

socket.on('user_offline', (username) => {
    document.querySelectorAll('.friend-item').forEach(el => {
        if (el.dataset.username === username) {
            const status = el.querySelector('.online-status');
            if (status) {
                status.textContent = '⚪ Офлайн';
                status.className = 'online-status';
            }
        }
    });
});

// Входящий звонок
let incomingCaller = null;

socket.on('incoming_call', (data) => {
    incomingCaller = data.from;
    notificationText.textContent = `📞 Входящий звонок от ${data.from}`;
    callNotification.style.display = 'block';
    
    // Звуковой сигнал
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.frequency.value = 800;
        gainNode.gain.value = 0.3;
        oscillator.start();
        
        // Прерывистый сигнал
        let count = 0;
        const interval = setInterval(() => {
            if (count > 5 || !callNotification.style.display || callNotification.style.display === 'none') {
                clearInterval(interval);
                oscillator.stop();
                audioCtx.close();
                return;
            }
            gainNode.gain.value = gainNode.gain.value === 0.3 ? 0 : 0.3;
            count++;
        }, 500);
        
        setTimeout(() => {
            clearInterval(interval);
            oscillator.stop();
            audioCtx.close();
        }, 6000);
    } catch (e) {}
    
    if (navigator.vibrate) navigator.vibrate([300, 100, 300, 100, 300]);
});

// Принять звонок
acceptCallBtn.addEventListener('click', async () => {
    if (!incomingCaller) return;
    
    try {
        localStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: noiseSuppression.checked,
                autoGainControl: true,
                channelCount: 1
            }
        });
        
        socket.emit('call_response', { response: 'accept', caller: incomingCaller });
        callNotification.style.display = 'none';
        callStatusText.textContent = `🔊 Разговор с ${incomingCaller}`;
        callBtn.style.display = 'none';
        endCallBtn.style.display = 'flex';
        isCallActive = true;
        selectedFriend = incomingCaller;
        isInitiator = false;
        
        createPeerConnection();
        
    } catch (error) {
        console.error('Ошибка принятия звонка:', error);
        showNotification('❌ Нет доступа к микрофону', 'error');
        socket.emit('call_response', { response: 'reject', caller: incomingCaller });
    }
});

// Отклонить звонок
rejectCallBtn.addEventListener('click', () => {
    if (incomingCaller) {
        socket.emit('call_response', { response: 'reject', caller: incomingCaller });
    }
    callNotification.style.display = 'none';
    incomingCaller = null;
});

socket.on('call_accepted', async (roomId) => {
    currentRoom = roomId;
    callStatusText.textContent = `🔊 Разговор с ${selectedFriend}`;
    createPeerConnection();
});

socket.on('call_connected', (roomId) => {
    currentRoom = roomId;
    callStatusText.textContent = `🔊 Разговор с ${selectedFriend}`;
    showNotification('🔊 Звонок начат!', 'success');
});

socket.on('call_rejected', () => {
    callStatusText.textContent = '❌ Звонок отклонен';
    showNotification('❌ Звонок отклонен', 'error');
    setTimeout(() => {
        callStatusText.textContent = selectedFriend ? `Выбран: ${selectedFriend}` : 'Готов к звонку';
        callBtn.style.display = 'flex';
        callBtn.disabled = false;
        endCallBtn.style.display = 'none';
        isCallActive = false;
        isInitiator = false;
    }, 1500);
});

socket.on('call_timeout', (message) => {
    showNotification(`⏰ ${message}`, 'warning');
    endCall();
});

socket.on('call_ended', () => {
    endCall();
    showNotification('📴 Звонок завершен', 'info');
});

// Обработка ошибок авторизации
socket.on('auth_error', (message) => {
    handleAuthError(message);
});

socket.on('error', (message) => {
    showNotification(`❌ ${message}`, 'error');
});

function handleAuthError(message = 'Сессия истекла') {
    showNotification(`🔒 ${message}`, 'error');
    localStorage.removeItem('pushcall_token');
    localStorage.removeItem('pushcall_user');
    currentUser = null;
    token = null;
    showAuthScreen();
    socket.disconnect();
}

// WebRTC
function createPeerConnection() {
    const config = {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun3.l.google.com:19302' }
        ],
        iceCandidatePoolSize: 10,
        bundlePolicy: 'balanced',
        rtcpMuxPolicy: 'require'
    };
    
    peerConnection = new RTCPeerConnection(config);
    
    if (localStream) {
        localStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localStream);
        });
    }
    
    peerConnection.ontrack = (event) => {
        remoteStream = event.streams[0];
        callStatusText.textContent = '🔊 Разговор в процессе...';
        showNotification('🔊 Соединение установлено!', 'success');
    };
    
    peerConnection.onicecandidate = (event) => {
        if (event.candidate && currentRoom) {
            socket.emit('webrtc_ice_candidate', {
                roomId: currentRoom,
                candidate: event.candidate
            });
        }
    };
    
    peerConnection.oniceconnectionstatechange = () => {
        const state = peerConnection.iceConnectionState;
        console.log('ICE состояние:', state);
        if (state === 'connected') {
            callStatusText.textContent = '🔊 Разговор в процессе...';
        } else if (state === 'disconnected' || state === 'failed') {
            endCall();
            showNotification('❌ Соединение потеряно', 'error');
        }
    };
    
    peerConnection.onconnectionstatechange = () => {
        const state = peerConnection.connectionState;
        console.log('Соединение состояние:', state);
        if (state === 'connected') {
            callStatusText.textContent = '🔊 Разговор в процессе...';
        } else if (state === 'disconnected' || state === 'failed') {
            endCall();
            showNotification('❌ Соединение разорвано', 'error');
        }
    };
    
    // Создаем offer если мы инициатор
    if (isInitiator && selectedFriend) {
        peerConnection.createOffer({
            offerToReceiveAudio: true,
            voiceActivityDetection: true
        })
        .then(offer => peerConnection.setLocalDescription(offer))
        .then(() => {
            socket.emit('webrtc_offer', {
                roomId: currentRoom,
                offer: peerConnection.localDescription
            });
        })
        .catch(err => {
            console.error('Ошибка создания offer:', err);
            showNotification('❌ Ошибка создания звонка', 'error');
        });
    }
}

// WebRTC сигналинг
socket.on('webrtc_offer', async (data) => {
    if (!peerConnection) return;
    try {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(data.offer));
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        socket.emit('webrtc_answer', {
            roomId: currentRoom,
            answer: peerConnection.localDescription
        });
    } catch (error) {
        console.error('Ошибка обработки offer:', error);
    }
});

socket.on('webrtc_answer', async (data) => {
    if (!peerConnection) return;
    try {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
    } catch (error) {
        console.error('Ошибка обработки answer:', error);
    }
});

socket.on('webrtc_ice_candidate', async (data) => {
    if (!peerConnection) return;
    try {
        await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (error) {
        console.error('Ошибка добавления ICE кандидата:', error);
    }
});

// Устройства ввода/вывода
function updateDeviceList(selectElement, devices, defaultLabel) {
    const currentValue = selectElement.value;
    selectElement.innerHTML = `<option value="default">${defaultLabel}</option>`;
    devices.forEach(device => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.textContent = device.label || `Устройство ${device.deviceId.slice(0, 8)}`;
        selectElement.appendChild(option);
    });
    if (currentValue) {
        selectElement.value = currentValue;
    }
}

// Изменение устройств
inputDevice.addEventListener('change', async () => {
    if (isCallActive) {
        showNotification('⚠️ Нельзя менять устройство во время звонка', 'warning');
        inputDevice.value = inputDevice.dataset.previousValue || 'default';
        return;
    }
    try {
        inputDevice.dataset.previousValue = inputDevice.value;
        const constraints = {
            audio: {
                deviceId: inputDevice.value !== 'default' ? { exact: inputDevice.value } : undefined,
                noiseSuppression: noiseSuppression.checked,
                echoCancellation: true,
                autoGainControl: true
            }
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (localStream) {
            localStream.getTracks().forEach(track => track.stop());
        }
        localStream = stream;
        showNotification('✅ Устройство изменено', 'success');
    } catch (error) {
        console.error('Ошибка изменения устройства:', error);
        showNotification('❌ Ошибка изменения устройства', 'error');
    }
});

// Шумоподавление
noiseSuppression.addEventListener('change', async () => {
    if (isCallActive) {
        showNotification('⚠️ Шумоподавление изменится при следующем звонке', 'warning');
        return;
    }
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        try {
            localStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    noiseSuppression: noiseSuppression.checked,
                    echoCancellation: true,
                    autoGainControl: true
                }
            });
            showNotification(`🌀 Шумоподавление ${noiseSuppression.checked ? 'включено' : 'выключено'}`, 'info');
        } catch (error) {
            console.error('Ошибка изменения шумоподавления:', error);
        }
    }
});

// Уведомления
function showNotification(message, type = 'info') {
    const existing = document.querySelector('.notification-custom');
    if (existing) existing.remove();
    
    const notification = document.createElement('div');
    notification.className = 'notification-custom';
    const colors = {
        success: '#00b894',
        error: '#e17055',
        warning: '#fdcb6e',
        info: '#6c5ce7'
    };
    
    notification.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        padding: 16px 24px;
        background: ${colors[type] || colors.info};
        color: ${type === 'warning' ? '#2d3436' : 'white'};
        border-radius: 12px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.4);
        z-index: 9999;
        animation: slideIn 0.3s ease;
        font-weight: 500;
        max-width: 400px;
        font-size: 15px;
    `;
    
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideIn {
            from { transform: translateX(100%); opacity: 0; }
            to { transform: translateX(0); opacity: 1; }
        }
        @keyframes slideOut {
            from { transform: translateX(0); opacity: 1; }
            to { transform: translateX(100%); opacity: 0; }
        }
    `;
    document.head.appendChild(style);
    
    notification.textContent = message;
    document.body.appendChild(notification);
    
    setTimeout(() => {
        notification.style.animation = 'slideOut 0.3s ease';
        setTimeout(() => {
            notification.remove();
            style.remove();
        }, 300);
    }, 4000);
}

// Инициализация устройств
async function initializeDevices() {
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter(d => d.kind === 'audioinput');
        const audioOutputs = devices.filter(d => d.kind === 'audiooutput');
        
        updateDeviceList(inputDevice, audioInputs, '🎤 По умолчанию');
        updateDeviceList(outputDevice, audioOutputs, '🔊 По умолчанию');
        
        // Сохраняем предыдущие значения
        inputDevice.dataset.previousValue = inputDevice.value;
    } catch (error) {
        console.error('Ошибка получения устройств:', error);
    }
}

// Обработка переподключения
socket.on('connect', () => {
    console.log('🔄 Соединение установлено');
    if (token && currentUser) {
        socket.emit('authenticate', token);
        loadFriends();
        startPing();
    }
    showNotification('🔄 Соединение восстановлено', 'success');
});

socket.on('connect_error', (error) => {
    console.error('❌ Ошибка подключения:', error);
    showNotification('🔌 Потеря соединения с сервером. Переподключение...', 'error');
});

socket.on('disconnect', (reason) => {
    console.log('🔌 Отключено:', reason);
    if (reason === 'io server disconnect' || reason === 'transport close') {
        // Сервер отключил, пытаемся переподключиться
        setTimeout(() => {
            if (!socket.connected) {
                socket.connect();
            }
        }, 1000);
    }
});

socket.on('pong', (data) => {
    // Поддержание соединения
});

// Force disconnect
socket.on('force_disconnect', (message) => {
    showNotification(`🔒 ${message}`, 'warning');
    socket.disconnect();
    setTimeout(() => socket.connect(), 2000);
});

console.log('📱 PushCall загружен!');
console.log('🔐 Сессии сохраняются в localStorage');
console.log('🔄 Автоматическое переподключение включено');