const mongoose = require('mongoose');

let mongoMemoryServer = null;
let retryTimer = null;

const connectDB = async () => {
  const connUri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/crm_sanmora';
  const isLocalUri = !process.env.MONGO_URI || connUri.includes('127.0.0.1') || connUri.includes('localhost');
  const isProd = process.env.NODE_ENV === 'production';

  try {
    // Set strictQuery option
    mongoose.set('strictQuery', false);

    // Use a generous timeout for remote/Atlas URIs so cold container DNS/TLS succeeds reliably
    const conn = await mongoose.connect(connUri, {
      maxPoolSize: 100,
      minPoolSize: 5,
      socketTimeoutMS: 45000,
      serverSelectionTimeoutMS: isLocalUri ? 3000 : 15000
    });

    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    console.log(`[Database] MongoDB Connected: ${conn.connection.host} (${conn.connection.name})`);
    return conn;
  } catch (error) {
    console.warn(`[Database Warning] MongoDB connection failed (${error.message}).`);

    // Never attempt to download/boot MongoMemoryServer in production or for an explicit remote URI
    if (isProd || !isLocalUri) {
      console.warn('[Database] Retrying remote MongoDB connection in 5s (verify MONGO_URI and Atlas Network Access)...');
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          connectDB().catch(() => {});
        }, 5000);
      }
      return null;
    }

    console.log(`[Database] Starting In-Memory MongoDB Server for local development...`);

    try {
      const { MongoMemoryServer } = require('mongodb-memory-server');
      mongoMemoryServer = await MongoMemoryServer.create();
      const memUri = mongoMemoryServer.getUri();

      const conn = await mongoose.connect(memUri);
      console.log(`[Database] Connected to In-Memory MongoDB: ${memUri}`);
      return conn;
    } catch (memErr) {
      console.error(`[Database Error] Could not start MongoDB connection: ${memErr.message}`);
      return null;
    }
  }
};

const closeDB = async () => {
  await mongoose.connection.close();
  if (mongoMemoryServer) {
    await mongoMemoryServer.stop();
  }
};

module.exports = { connectDB, closeDB };
