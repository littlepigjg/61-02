const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const path = require('path');
const { execSync } = require('child_process');
const config = require('../config.json');
const ChannelManager = require('./channel-manager');
const AudioStreamer = require('./audio-streamer');
const WebSocketServer = require('./ws-server');
const SchedulerManager = require('./scheduler-manager');

let ffmpegAvailable = false;
try {
  execSync('ffmpeg -version 2>nul', { stdio: 'ignore' });
  ffmpegAvailable = true;
} catch (e) {}

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err);
  console.error(err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('UNHANDLED REJECTION:', reason);
});

const app = express();
app.use(cors());

app.use((req, res, next) => {
  let userId = null;
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)listener_uid=([^;]+)/);
    if (match) {
      userId = match[1];
    }
  }
  if (!userId) {
    userId = crypto.randomUUID();
    res.cookie('listener_uid', userId, {
      maxAge: 24 * 60 * 60 * 1000,
      httpOnly: false,
      sameSite: 'lax'
    });
  }
  req.listenerUid = userId;
  next();
});

const rawBodyBuffer = (req, res, buf, encoding) => {
  if (buf && buf.length) {
    req.rawBody = buf.toString(encoding || 'utf8');
  }
};

app.use(express.json({ verify: rawBodyBuffer }));

const frontendPath = path.join(__dirname, '../../frontend');
app.use(express.static(frontendPath));

const channelManager = new ChannelManager(config);
channelManager.init();

const schedulerManager = new SchedulerManager(channelManager, path.join(__dirname, '../data'));
schedulerManager.init();

const audioStreamer = new AudioStreamer(channelManager);

const wsServer = new WebSocketServer(config.wsPort, channelManager, ffmpegAvailable);
wsServer.start();

app.get('/api/channels', (req, res) => {
  const channels = channelManager.getAllChannels();
  res.json(channels);
});

app.get('/api/channels/:channelId', (req, res) => {
  const channel = channelManager.getChannel(req.params.channelId);
  if (!channel) {
    return res.status(404).json({ error: 'Channel not found' });
  }
  res.json({
    id: channel.id,
    name: channel.name,
    description: channel.description,
    isPlaying: channel.isPlaying,
    currentTrack: channel.currentTrack ? {
      title: channel.currentTrack.title,
      filename: channel.currentTrack.filename
    } : null,
    listeners: channel.listeners,
    volume: channel.volume,
    currentIndex: channel.currentIndex
  });
});

app.get('/api/channels/:channelId/playlist', (req, res) => {
  const channel = channelManager.getChannel(req.params.channelId);
  if (!channel) {
    return res.status(404).json({ error: 'Channel not found' });
  }
  const playlist = channelManager.getPlaylist(req.params.channelId);
  res.json(playlist.map((t, i) => ({
    index: i,
    title: t.title,
    filename: t.filename
  })));
});

app.post('/api/channels/:channelId/play', (req, res) => {
  const { index } = req.body || {};
  const track = channelManager.play(req.params.channelId, index);
  if (track === null) {
    return res.status(404).json({ error: 'No tracks available' });
  }
  res.json({ success: true, track });
});

app.post('/api/channels/:channelId/pause', (req, res) => {
  const result = channelManager.pause(req.params.channelId);
  res.json({ success: result });
});

app.post('/api/channels/:channelId/resume', (req, res) => {
  const result = channelManager.resume(req.params.channelId);
  res.json({ success: result });
});

app.post('/api/channels/:channelId/next', (req, res) => {
  const track = channelManager.next(req.params.channelId);
  res.json({ success: true, track });
});

app.post('/api/channels/:channelId/prev', (req, res) => {
  const track = channelManager.prev(req.params.channelId);
  res.json({ success: true, track });
});

app.post('/api/channels/:channelId/volume', (req, res) => {
  const { volume } = req.body;
  if (volume === undefined) {
    return res.status(400).json({ error: 'Volume is required' });
  }
  const result = channelManager.setVolume(req.params.channelId, volume);
  res.json({ success: result, volume: channelManager.getChannel(req.params.channelId)?.volume });
});

app.get('/stream/:channelId', (req, res) => {
  const channelId = req.params.channelId;
  const channel = channelManager.getChannel(channelId);
  const userId = req.listenerUid;

  if (!channel) {
    return res.status(404).send('Channel not found');
  }

  let contentType = 'audio/mpeg';
  if (!ffmpegAvailable) {
    const currentTrack = channelManager.getCurrentTrack(channelId);
    if (currentTrack) {
      const ext = currentTrack.filename.split('.').pop().toLowerCase();
      if (ext === 'wav') contentType = 'audio/wav';
      else if (ext === 'ogg') contentType = 'audio/ogg';
      else if (ext === 'flac') contentType = 'audio/flac';
      else if (ext === 'm4a' || ext === 'aac') contentType = 'audio/aac';
    }
  }

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Accept-Ranges', 'none');
  res.status(200);

  const result = audioStreamer.createClientStream(channelId, userId, true);
  if (!result) {
    res.end();
    return;
  }

  const { stream: clientStream, connectionId } = result;
  res.setHeader('X-Connection-Id', connectionId);

  clientStream.pipe(res);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      clientStream.unpipe(res);
    } catch (e) {}
    try {
      clientStream.destroy();
    } catch (e) {}
  };

  req.on('close', cleanup);
  req.on('aborted', cleanup);
  res.on('close', cleanup);
  res.on('finish', cleanup);
  clientStream.on('error', cleanup);
});

app.post('/api/listeners/leave', (req, res) => {
  let body = req.body;
  if ((!body || Object.keys(body).length === 0) && req.rawBody) {
    try {
      body = JSON.parse(req.rawBody);
    } catch (e) {}
  }
  const userId = req.listenerUid;
  if (!userId) {
    return res.json({ success: false });
  }
  const affected = audioStreamer.removeAllStreamsForUser(userId);
  res.json({ success: true, affectedChannels: affected, userId });
});

app.post('/api/listeners/heartbeat', (req, res) => {
  const { connectionId, channelId } = req.body || {};
  let success = false;
  if (connectionId) {
    success = audioStreamer.listenerManager.touch(connectionId, channelId);
  }
  res.json({ success });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/schedules', (req, res) => {
  const { activeOnly } = req.query;
  const rules = activeOnly === 'true'
    ? schedulerManager.getActiveRules()
    : schedulerManager.getAllRules();
  res.json(rules);
});

app.get('/api/schedules/:id', (req, res) => {
  const rule = schedulerManager.getRule(req.params.id);
  if (!rule) {
    return res.status(404).json({ error: 'Schedule rule not found' });
  }
  res.json(rule);
});

app.post('/api/schedules', (req, res) => {
  const result = schedulerManager.createRule(req.body || {});
  if (!result.success) {
    return res.status(400).json({ error: result.errors || result.error });
  }
  res.status(201).json(result.rule);
});

app.put('/api/schedules/:id', (req, res) => {
  const result = schedulerManager.updateRule(req.params.id, req.body || {});
  if (!result.success) {
    return res.status(result.errors ? 400 : 404).json({ error: result.errors || result.error });
  }
  res.json(result.rule);
});

app.patch('/api/schedules/:id/toggle', (req, res) => {
  const { enabled } = req.body || {};
  if (enabled === undefined || typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled (boolean) is required' });
  }
  const result = schedulerManager.toggleRule(req.params.id, enabled);
  if (!result.success) {
    return res.status(404).json({ error: result.error });
  }
  res.json(result.rule);
});

app.post('/api/schedules/:id/trigger', (req, res) => {
  const result = schedulerManager.triggerRuleNow(req.params.id);
  if (!result.success) {
    return res.status(404).json({ error: result.error });
  }
  res.json({ success: true, rule: result.rule });
});

app.delete('/api/schedules/:id', (req, res) => {
  const result = schedulerManager.deleteRule(req.params.id);
  if (!result.success) {
    return res.status(404).json({ error: result.error });
  }
  res.json({ success: true });
});

app.get('/api/config', (req, res) => {
  res.json({
    ffmpegAvailable: ffmpegAvailable,
    port: config.port,
    wsPort: config.wsPort
  });
});

app.listen(config.port, () => {
  console.log(`\n=== 内网音频广播服务已启动 ===`);
  console.log(`HTTP 服务端口: ${config.port}`);
  console.log(`WebSocket 端口: ${config.wsPort}`);
  console.log(`音乐目录: ${path.resolve(config.musicBaseDir)}`);
  console.log(`\n频道列表:`);
  for (const ch of config.channels) {
    console.log(`  [${ch.name}] - /stream/${ch.id}`);
    console.log(`    目录: ${path.join(config.musicBaseDir, ch.dir)}`);
  }
  console.log(`\n前端页面: http://localhost:${config.port}/`);
  console.log(`DJ 控制台: http://localhost:${config.port}/dj.html`);
  console.log(`\n提示: 请确保系统已安装 ffmpeg`);
});

process.on('SIGINT', () => {
  console.log('\n正在关闭服务...');
  schedulerManager.shutdown();
  audioStreamer.shutdown();
  wsServer.stop();
  process.exit(0);
});
