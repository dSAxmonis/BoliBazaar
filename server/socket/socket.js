const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");

let ioInstance = null;

// Each user joins a private room "user:<id>", so every open tab of that
// user receives their notifications (a plain userId -> socketId map only
// remembers the last tab that connected).
const userRoom = (userId) => `user:${userId}`;

const setupSocket = (server) => {
    const io = new Server(server, {
        cors: {
            origin: [
                process.env.FRONTEND_URL || 'http://localhost:5173',
                'http://localhost:5174',
                'https://boli-bazaar-pearl.vercel.app',
                'https://bolibazaar.vercel.app',
                'https://bolibazaar-git-main.vercel.app'
            ],
            credentials: true,
        },
    });

    ioInstance = io;

    io.use((socket, next) => {
        let token = socket.handshake.auth?.token || socket.handshake.query?.token;
        if (!token) {
            const cookieHeader = socket.handshake.headers.cookie;
            if (cookieHeader) {
                const cookies = cookieHeader.split(';');
                for (let cookie of cookies) {
                    const [name, value] = cookie.trim().split('=');
                    if (name === 'token') {
                        token = value;
                        break;
                    }
                }
            }
        }

        if (!token) {
            return next(new Error("Authentication error"));
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            socket.user = decoded;
            next();
        } catch (error) {
            return next(new Error("Authentication error"));
        }
    });

    io.on("connection", (socket) => {
        socket.join(userRoom(socket.user.id));
        // Socket.io removes the socket from all its rooms on disconnect.
    });

    return io;
};

const getIo = () => ioInstance;

// Send an event to every connected tab of one user. Safe to call when the
// socket server is not running or the user is offline (they still get the
// stored DB notification).
const emitToUser = (userId, event, payload) => {
    if (!ioInstance || userId === null || userId === undefined) return;
    ioInstance.to(userRoom(userId)).emit(event, payload);
};

module.exports = {
    setupSocket,
    getIo,
    emitToUser
};
