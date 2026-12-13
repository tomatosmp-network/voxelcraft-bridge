'use strict';

/**
 * VoxelCraft 3D <-> Real Minecraft Java Server WebSocket Bridge v2.0
 * Full Multi-Chunk Exposed-Surface Streaming + Rich Block Mapping + Live Movement/Chat Sync
 */

const http = require('http');
const { WebSocketServer } = require('ws');
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const PORT = Number(process.env.PORT || 8081);
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 20);
const DEFAULT_MC_VERSION = process.env.MC_VERSION || '1.21.4';
const CHUNK_RADIUS = 3; // 7x7 chunks = 112x112 blocks around player!
const sessions = new Set();

const AIR_OR_TRANSPARENT = new Set([
  'air', 'cave_air', 'void_air', 'water', 'lava',
  'glass', 'glass_pane', 'oak_leaves', 'spruce_leaves', 'birch_leaves',
  'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves',
  'cherry_leaves', 'azalea_leaves', 'flowering_azalea_leaves',
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush',
  'torch', 'wall_torch', 'lantern', 'soul_lantern', 'vine', 'ladder', 'barrier'
]);

function isTransparentName(name) {
  if (!name) return true;
  const n = String(name).toLowerCase();
  if (AIR_OR_TRANSPARENT.has(n)) return true;
  if (n.includes('glass') || n.includes('leaves') || n.includes('fence') || n.includes('door') || n.includes('sign') || n.includes('carpet') || n.includes('button') || n.includes('pressure_plate') || n.includes('rail') || n.includes('flower') || n.includes('sapling') || n.includes('banner')) return true;
  return false;
}

function mapMcBlockToVoxelCraft(mcName) {
  if (!mcName) return null;
  const n = String(mcName).toLowerCase();
  if (n === 'air' || n === 'cave_air' || n === 'void_air' || n === 'barrier' || n === 'light') return null;
  if (n === 'short_grass' || n === 'tall_grass' || n === 'fern' || n === 'large_fern' || n === 'seagrass' || n === 'tall_seagrass' || n === 'kelp' || n === 'kelp_plant') return null;
  if (n.includes('sign') || n.includes('banner') || n.includes('carpet') || n.includes('button') || n.includes('pressure_plate') || n.includes('rail') || n.includes('vine') || n.includes('string') || n.includes('tripwire') || n.includes('redstone_wire') || n.includes('lever')) return null;

  if (n === 'grass_block' || n === 'mycelium' || n === 'podzol' || n === 'moss_block') return 'grass';
  if (n === 'dirt' || n === 'coarse_dirt' || n === 'rooted_dirt' || n === 'farmland' || n === 'dirt_path' || n === 'mud') return 'dirt';
  if (n === 'bedrock') return 'bedrock';
  if (n === 'water' || n === 'bubble_column') return 'water';
  if (n === 'lava') return 'lava';
  if (n === 'sand' || n === 'red_sand' || n === 'gravel' || n === 'suspicious_sand') return 'sand';
  if (n.includes('sandstone') || n.includes('smooth_quartz') || n.includes('quartz_block') || n.includes('quartz_pillar') || n.includes('quartz_bricks') || n.includes('quartz_stairs') || n.includes('quartz_slab') || n.includes('bone_block') || n.includes('calcite') || n.includes('white_concrete') || n.includes('white_wool') || n.includes('white_terracotta')) return 'sandstone';
  if (n.includes('log') || n.includes('wood') || n.includes('stem') || n.includes('hyphae') || n.includes('brown_concrete') || n.includes('brown_wool') || n.includes('brown_terracotta')) return 'wood';
  if (n.includes('leaves') || n.includes('green_wool') || n.includes('green_concrete') || n.includes('lime_wool') || n.includes('lime_concrete') || n.includes('azalea')) return 'leaves';
  if (n.includes('planks') || n.includes('oak_') || n.includes('spruce_') || n.includes('birch_') || n.includes('jungle_') || n.includes('acacia_') || n.includes('dark_oak_') || n.includes('cherry_') || n.includes('bamboo_') || n.includes('bookshelf') || n.includes('hay_block') || n.includes('yellow_concrete') || n.includes('yellow_wool')) return 'planks';
  if (n === 'crafting_table' || n === 'fletching_table' || n === 'cartography_table' || n === 'smithing_table') return 'crafting_table';
  if (n === 'furnace' || n === 'blast_furnace' || n === 'smoker' || n === 'dispenser' || n === 'dropper' || n === 'observer') return 'furnace';
  if (n.includes('chest') || n === 'barrel' || n.includes('shulker_box')) return 'chest';
  if (n.includes('glass')) return 'glass';
  if (n === 'coal_ore' || n === 'deepslate_coal_ore' || n === 'coal_block') return 'coal_ore';
  if (n === 'iron_ore' || n === 'deepslate_iron_ore' || n === 'iron_block' || n === 'raw_iron_block') return 'iron_ore';
  if (n === 'gold_ore' || n === 'deepslate_gold_ore' || n === 'gold_block' || n === 'raw_gold_block') return 'gold_ore';
  if (n === 'diamond_ore' || n === 'deepslate_diamond_ore' || n === 'diamond_block' || n === 'emerald_block' || n === 'cyan_concrete' || n === 'light_blue_concrete') return 'diamond_ore';
  if (n === 'obsidian' || n === 'crying_obsidian' || n === 'black_concrete' || n === 'black_wool' || n.includes('blackstone')) return 'obsidian';
  if (n === 'netherrack' || n === 'crimson_nylium' || n === 'nether_bricks' || n === 'red_nether_bricks' || n === 'red_concrete' || n === 'red_wool' || n === 'red_terracotta' || n === 'redstone_block') return 'netherrack';
  if (n === 'soul_sand' || n === 'soul_soil') return 'soul_sand';
  if (n === 'nether_quartz_ore') return 'nether_quartz_ore';
  if (n === 'glowstone' || n === 'shroomlight' || n === 'sea_lantern' || n === 'ochre_froglight' || n === 'jack_o_lantern' || n === 'beacon') return 'glowstone';
  if (n === 'nether_portal' || n === 'purple_concrete' || n === 'purple_wool' || n === 'magenta_concrete' || n === 'amethyst_block') return 'nether_portal';
  if (n === 'snow' || n === 'snow_block' || n === 'powder_snow') return 'snow';
  if (n === 'ice' || n === 'packed_ice' || n === 'blue_ice' || n === 'blue_concrete' || n === 'blue_wool') return 'ice';
  if (n === 'cactus') return 'cactus';
  if (n === 'tnt') return 'tnt';
  if (n.includes('brick') || n.includes('terracotta') || n.includes('copper') || n.includes('orange_concrete') || n.includes('orange_wool')) return 'brick';
  if (n.includes('torch') || n.includes('lantern')) return 'torch';
  if (n.includes('poppy') || n.includes('tulip') || n.includes('rose')) return 'flower_red';
  if (n.includes('dandelion') || n.includes('sunflower')) return 'flower_yellow';
  if (n.includes('cobblestone') || n.includes('stone_brick') || n.includes('deepslate') || n.includes('tuff') || n.includes('basalt') || n.includes('gray_concrete')) return 'cobblestone';
  return 'stone';
}

function extractReadableKick(reason) {
  if (!reason) return 'Disconnected';
  if (typeof reason === 'string') return reason.slice(0, 320);
  const parts = [];
  const walk = (node) => {
    if (!node) return;
    if (typeof node === 'string') { parts.push(node); return; }
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === 'object') {
      if (typeof node.text === 'string' && node.text) parts.push(node.text);
      if (node.value && typeof node.value === 'string') parts.push(node.value);
      if (node.value && typeof node.value === 'object') walk(node.value);
      if (node.extra) walk(node.extra);
    }
  };
  walk(reason);
  const joined = parts.join('').replace(/\s+/g, ' ').trim();
  return (joined || JSON.stringify(reason)).slice(0, 320);
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === 1) {
    try { ws.send(JSON.stringify(payload)); } catch (_) {}
  }
}

function validateHost(host) {
  const clean = String(host || '').trim();
  if (!clean || clean.length > 253) return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(clean)) return null;
  return clean;
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.url === '/' || req.url === '/health' || req.url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      service: 'VoxelCraft Minecraft Bridge',
      version: '2.0.0',
      defaultMcVersion: DEFAULT_MC_VERSION,
      activeSessions: sessions.size,
      maxSessions: MAX_SESSIONS
    }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'Not found. Connect via WebSocket on /bridge' }));
});

const wss = new WebSocketServer({ server, path: '/bridge' });

wss.on('connection', (ws) => {
  if (sessions.size >= MAX_SESSIONS) {
    safeSend(ws, { type: 'error', message: 'Bridge server is full. Please try again shortly.' });
    ws.close();
    return;
  }

  let bot = null;
  let playerTimer = null;
  let chunkStreamTimer = null;
  let closed = false;
  const sentChunks = new Set();
  sessions.add(ws);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    sessions.delete(ws);
    if (playerTimer) { clearInterval(playerTimer); playerTimer = null; }
    if (chunkStreamTimer) { clearInterval(chunkStreamTimer); chunkStreamTimer = null; }
    sentChunks.clear();
    if (bot) {
      try { bot.quit('VoxelCraft client disconnected'); } catch (_) {}
      try { bot.end(); } catch (_) {}
      bot = null;
    }
  };

  // Stream one 16x16 Minecraft chunk (exposed surface blocks only -> super fast & clean!)
  const streamChunk = (cx, cz, centerY) => {
    if (!bot || !bot.world) return false;
    const key = `${cx},${cz}`;
    if (sentChunks.has(key)) return false;

    const x0 = cx * 16;
    const z0 = cz * 16;
    // Verify chunk is actually loaded in mineflayer before scanning
    const probe = bot.blockAt(new Vec3(x0, Math.floor(centerY), z0));
    if (!probe) return false;

    sentChunks.add(key);
    const minY = Math.max(-60, Math.floor(centerY) - 28);
    const maxY = Math.min(315, Math.floor(centerY) + 38);
    const batch = [];
    const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];

    for (let lx = 0; lx < 16; lx++) {
      const wx = x0 + lx;
      for (let lz = 0; lz < 16; lz++) {
        const wz = z0 + lz;
        for (let wy = minY; wy <= maxY; wy++) {
          const blk = bot.blockAt(new Vec3(wx, wy, wz));
          if (!blk) continue;
          const mapped = mapMcBlockToVoxelCraft(blk.name);
          if (!mapped) continue;

          // Only send exposed blocks (adjacent to air or transparent block)
          let exposed = false;
          for (let d = 0; d < 6; d++) {
            const nb = bot.blockAt(new Vec3(wx + dirs[d][0], wy + dirs[d][1], wz + dirs[d][2]));
            if (!nb || isTransparentName(nb.name)) {
              exposed = true;
              break;
            }
          }
          if (exposed) batch.push([wx, wy, wz, mapped]);
        }
      }
    }

    if (batch.length > 0) {
      const CHUNK_SEND = 1200;
      for (let i = 0; i < batch.length; i += CHUNK_SEND) {
        safeSend(ws, { type: 'blocks_batch', blocks: batch.slice(i, i + CHUNK_SEND) });
      }
    }
    return true;
  };

  const streamNearbyChunks = () => {
    if (!bot || !bot.entity) return;
    const pcx = Math.floor(bot.entity.position.x / 16);
    const pcz = Math.floor(bot.entity.position.z / 16);
    const py = bot.entity.position.y;
    // Stream spiral out from player chunk so closest blocks appear first!
    const coords = [];
    for (let dx = -CHUNK_RADIUS; dx <= CHUNK_RADIUS; dx++) {
      for (let dz = -CHUNK_RADIUS; dz <= CHUNK_RADIUS; dz++) {
        coords.push([pcx + dx, pcz + dz, dx * dx + dz * dz]);
      }
    }
    coords.sort((a, b) => a[2] - b[2]);
    let streamedThisTick = 0;
    for (const [cx, cz] of coords) {
      if (streamedThisTick >= 3) break; // Smooth pacing (3 chunks per 250ms)
      if (streamChunk(cx, cz, py)) streamedThisTick++;
    }
  };

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch (_) { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'connect') {
      if (bot) { try { bot.quit(); } catch (_) {} bot = null; }
      sentChunks.clear();
      const host = validateHost(msg.host);
      const port = Math.max(1, Math.min(65535, Number(msg.port) || 25565));
      const username = String(msg.username || 'VoxelPlayer').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'VoxelPlayer';
      const version = msg.version ? String(msg.version).trim() : DEFAULT_MC_VERSION;

      if (!host) {
        safeSend(ws, { type: 'error', message: 'Invalid Minecraft Server IP / Domain.' });
        return;
      }

      safeSend(ws, { type: 'status', message: `Connecting to ${host}:${port} (MC ${version}) as ${username}...` });

      try {
        bot = mineflayer.createBot({
          host,
          port,
          username,
          auth: 'offline',
          version,
          connectTimeout: 15000,
          checkTimeoutInterval: 20000
        });
      } catch (err) {
        safeSend(ws, { type: 'error', message: 'Failed to start Minecraft client: ' + err.message });
        return;
      }

      bot.once('spawn', () => {
        if (!bot || !bot.entity) return;
        const p = bot.entity.position;
        safeSend(ws, {
          type: 'connected',
          host,
          port,
          username: bot.username,
          version: bot.version,
          pos: { x: p.x, y: p.y, z: p.z },
          yaw: bot.entity.yaw || 0,
          pitch: bot.entity.pitch || 0,
          health: bot.health ?? 20,
          food: bot.food ?? 20,
          gameMode: (bot.game && bot.game.gameMode) || 'survival',
          dimension: (bot.game && bot.game.dimension) || 'overworld'
        });

        // Start continuous multi-chunk world streaming!
        if (chunkStreamTimer) clearInterval(chunkStreamTimer);
        setTimeout(streamNearbyChunks, 300);
        chunkStreamTimer = setInterval(streamNearbyChunks, 250);

        if (playerTimer) clearInterval(playerTimer);
        playerTimer = setInterval(() => {
          if (!bot || !bot.players) return;
          const list = [];
          for (const [name, pInfo] of Object.entries(bot.players)) {
            if (name === bot.username) continue;
            if (!pInfo || !pInfo.entity) continue;
            const ep = pInfo.entity.position;
            list.push({
              username: name,
              x: Number(ep.x.toFixed(2)),
              y: Number(ep.y.toFixed(2)),
              z: Number(ep.z.toFixed(2)),
              yaw: Number((pInfo.entity.yaw || 0).toFixed(2))
            });
          }
          safeSend(ws, { type: 'players', players: list });
        }, 180);
      });

      bot.on('chunkColumnLoad', (point) => {
        if (!bot || !bot.entity || !point) return;
        const cx = Math.floor(point.x / 16);
        const cz = Math.floor(point.z / 16);
        const pcx = Math.floor(bot.entity.position.x / 16);
        const pcz = Math.floor(bot.entity.position.z / 16);
        if (Math.abs(cx - pcx) <= CHUNK_RADIUS && Math.abs(cz - pcz) <= CHUNK_RADIUS) {
          streamChunk(cx, cz, bot.entity.position.y);
        }
      });

      bot.on('messagestr', (message) => {
        const clean = String(message || '').trim();
        if (clean) safeSend(ws, { type: 'chat', message: clean });
      });

      bot.on('health', () => {
        if (!bot) return;
        safeSend(ws, { type: 'health', health: bot.health ?? 20, food: bot.food ?? 20 });
      });

      bot.on('blockUpdate', (_oldBlock, newBlock) => {
        if (!newBlock || !newBlock.position) return;
        safeSend(ws, {
          type: 'block_update',
          x: newBlock.position.x,
          y: newBlock.position.y,
          z: newBlock.position.z,
          blockId: mapMcBlockToVoxelCraft(newBlock.name)
        });
      });

      bot.on('kicked', (reason) => {
        const readable = extractReadableKick(reason);
        console.log('[KICKED]', readable);
        safeSend(ws, { type: 'error', message: 'Kicked by server: ' + readable });
      });

      bot.on('error', (err) => {
        safeSend(ws, { type: 'error', message: 'Server error: ' + (err && err.message ? err.message : String(err)) });
      });

      bot.on('end', (reason) => {
        safeSend(ws, { type: 'disconnected', reason: String(reason || 'Connection closed') });
      });
      return;
    }

    if (!bot || !bot.entity) return;

    if (msg.type === 'move') {
      try {
        if (typeof msg.yaw === 'number' && typeof msg.pitch === 'number') {
          bot.look(msg.yaw, msg.pitch, true).catch(() => {});
        }
        if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
          const dist = bot.entity.position.distanceTo(new Vec3(msg.x, msg.y, msg.z));
          if (dist > 0.05 && dist < 8) {
            bot.entity.position.set(msg.x, msg.y, msg.z);
          }
        }
      } catch (_) {}
    } else if (msg.type === 'chat' && typeof msg.message === 'string') {
      const txt = msg.message.trim().slice(0, 200);
      if (txt) { try { bot.chat(txt); } catch (_) {} }
    } else if (msg.type === 'scan') {
      sentChunks.clear();
      streamNearbyChunks();
    } else if (msg.type === 'dig' && typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
      try {
        const target = bot.blockAt(new Vec3(Math.floor(msg.x), Math.floor(msg.y), Math.floor(msg.z)));
        if (target && bot.canDigBlock(target)) bot.dig(target).catch(() => {});
      } catch (_) {}
    } else if (msg.type === 'disconnect') {
      cleanup();
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
});

process.on('uncaughtException', (err) => {
  console.error('[Bridge Uncaught]', err && err.message ? err.message : err);
});

process.on('unhandledRejection', (err) => {
  console.error('[Bridge Rejection]', err && err.message ? err.message : err);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`VoxelCraft Minecraft Bridge v2.0 listening on port ${PORT} (MC ${DEFAULT_MC_VERSION}, WebSocket path: /bridge)`);
});
