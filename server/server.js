import express from 'express';
import cors from 'cors';
import './configs/env.js';
import connectDB, { closeDatabase, isDatabaseReady } from './configs/db.js';
import userRouter from './routes/userRoutes.js';
import chatRouter from './routes/chatRoutes.js';
import messageRouter from './routes/messageRoutes.js';
import creditRouter from './routes/creditsRoutes.js';
import { stripeWebHooks } from './controllers/webhooks.js';
import MessageRequest from './models/MessageRequest.js';


const app = express();

await connectDB();

// The (userId, idempotencyKey) unique index is what makes concurrent
// duplicate submissions claim a key exactly once; wait for it before
// accepting traffic instead of racing the first requests after a cold start.
try {
    await MessageRequest.init();
} catch (error) {
    console.error('Failed to initialize message request indexes:', error.message);
    process.exit(1);
}

//stripe webhooks

app.post('/api/stripe', express.raw({type: 'application/json'}), stripeWebHooks)

//middleware
app.use(cors())
app.use(express.json())

//routes
app.get('/', (req, res)=> res.send("server is live"))
app.get('/health', (req, res) => {
    const databaseReady = isDatabaseReady();

    res.status(databaseReady ? 200 : 503).json({
        success: databaseReady,
        status: databaseReady ? 'ok' : 'degraded',
        database: databaseReady ? 'connected' : 'disconnected',
    });
})
app.use('/api/user', userRouter);
app.use('/api/chat', chatRouter);
app.use('/api/message', messageRouter)
app.use('/api/credits', creditRouter)

const PORT = Number.parseInt(process.env.PORT || '3000', 10);

const server = app.listen(PORT, ()=> console.log(`server is running on port, ${PORT}`))

let shuttingDown = false
const shutdown = async (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`${signal} received, shutting down`)
    const forceExit = setTimeout(() => process.exit(1), 10000)
    forceExit.unref()
    server.close(async () => {
        clearTimeout(forceExit)
        await closeDatabase()
        process.exit(0)
    })
    if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections()
    }
}

process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))