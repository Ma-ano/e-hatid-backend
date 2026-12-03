import { Router } from "express";
import mongoose from 'mongoose';

export const healthRouter = Router();

healthRouter.get('/ready', async (_req,res) => {
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) throw new Error('Disconnected');
    const hello = await mongoose.connection.db.admin().command({hello:1, maxTimeMS:2000});
    const ready = Boolean(hello.isWritablePrimary && (hello.setName || hello.msg === 'isdbgrid'));
    res.status(ready ? 200 : 503).json({status:ready ? 'ready' : 'not_ready', database: true, transactions:ready});
  } catch {
    res.status(503).json({status:'not_ready',database:false,transactions:false});
  }
});

healthRouter.get("/", (_req, res) => {
  res.status(200).json({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});
