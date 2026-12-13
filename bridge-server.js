'use strict';

/**
 * VoxelCraft 3D <-> Real Minecraft Java Server WebSocket Bridge v2.2
 * - Auto Y-Origin Normalization (maps MC ground Y -> VoxelCraft Y=10 so player never falls or clips MAX_Y=48!)
 * - Immediate Spawn-Chunk Streaming on connect (instant ground under feet!)
 * - Exact VoxelCraft Block ID Mapping (66 valid IDs — zero grass-fallback bugs!)
 */

const http = require('http');
const { WebSocketServer } = require('ws');
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const PORT = Number(process.env.PORT || 8081);
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 20);
const DEFAULT_MC_VERSION = process.env.MC_VERSION || '1.21.4';
const CHUNK_RADIUS = 3; // 7x7 chunks = 112x112 blocks around player
const TARGET_VC_SPAWN_Y = 10; // Safely inside VoxelCraft MIN_Y (-20) .. MAX_Y (48)
const sessions = new Set();

const AIR_OR_TRANSPARENT = new Set([
  'air', 'cave_air', 'void_air', 'water', 'lava', 'bubble_column',
  'glass', 'glass_pane', 'tinted_glass',
  'oak_leaves', 'spruce_leaves', 'birch_leaves', 'jungle_leaves',
  'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves', 'cherry_leaves',
  'azalea_leaves', 'flowering_azalea_leaves', 'pale_oak_leaves',
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush',
  'torch', 'wall_torch', 'soul_torch', 'soul_wall_torch', 'redstone_torch',
  'lantern', 'soul_lantern', 'vine', 'ladder', 'barrier', 'light', 'snow'
]);

function isTransparentName(name) {
  if (!name) return true;
  const n = String(name).toLowerCase();
  if (AIR_OR_TRANSPARENT.has(n)) return true;
  if (
    n.includes('glass') || n.includes('leaves') || n.includes('fence') ||
    n.includes('door') || n.includes('trapdoor') || n.includes('sign') ||
    n.includes('carpet') || n.includes('button') || n.includes('pressure_plate') ||
    n.includes('rail') || n.includes('flower') || n.includes('sapling') ||
    n.includes('banner') || n.includes('stairs') || n.includes('slab') ||
    n.includes('wall') || n.includes('pane') || n.includes('bars') ||
    n.includes('chain') || n.includes('torch') || n.includes('web')
  ) return true;
  return false;
}

function mapMcBlockToVoxelCraft(mcName) {
  if (!mcName) return null;
  const n = String(mcName).toLowerCase();

  if (
    n === 'air' || n === 'cave_air' || n === 'void_air' || n === 'barrier' || n === 'light' ||
    n === 'short_grass' || n === 'tall_grass' || n === 'fern' || n === 'large_fern' ||
    n === 'dead_bush' || n === 'seagrass' || n === 'tall_seagrass' || n === 'kelp' || n === 'kelp_plant' ||
    n === 'sugar_cane' || n === 'wheat' || n === 'carrots' || n === 'potatoes' || n === 'beetroots' ||
    n.includes('sign') || n.includes('banner') || n.includes('carpet') || n.includes('button') ||
    n.includes('pressure_plate') || n.includes('rail') || n.includes('vine') || n.includes('string') ||
    n.includes('tripwire') || n.includes('redstone_wire') || n.includes('lever') ||
    n.includes('sapling') || n.includes('torch') || n.includes('ladder') || n.includes('cobweb') ||
    n.includes('lily_pad') || n.includes('mushroom') || n.includes('coral') || n.includes('candle')
  ) return null;

  if (n === 'poppy' || n === 'rose_bush' || n === 'red_tulip' || n === 'pink_tulip' || n === 'peony' || n === 'lilac' || n === 'allium' || n === 'cornflower') return 'flower_red';
  if (n === 'dandelion' || n === 'sunflower' || n === 'orange_tulip' || n === 'oxeye_daisy' || n === 'azure_bluet' || n === 'white_tulip') return 'flower_yellow';

  if (n === 'grass_block') return 'grass';
  if (n === 'podzol' || n === 'mycelium' || n === 'moss_block') return 'podzol';
  if (n === 'dirt' || n === 'coarse_dirt' || n === 'rooted_dirt' || n === 'farmland' || n === 'dirt_path' || n === 'mud' || n === 'packed_mud') return 'dirt';
  if (n === 'bedrock') return 'bedrock';
  if (n === 'water' || n === 'bubble_column') return 'water';
  if (n === 'lava') return 'lava';
  if (n === 'red_sand' || n === 'red_sandstone' || n.includes('red_sandstone')) return 'red_sand';
  if (n === 'sand' || n === 'suspicious_sand') return 'sand';
  if (n.includes('sandstone')) return 'sandstone';
  if (n === 'gravel' || n === 'suspicious_gravel') return 'gravel';
  if (n === 'clay') return 'clay';
  if (n === 'snow' || n === 'snow_block' || n === 'powder_snow') return 'snow';
  if (n === 'packed_ice' || n === 'blue_ice') return 'packed_ice';
  if (n === 'ice' || n === 'frosted_ice') return 'ice';
  if (n === 'cactus') return 'cactus';

  if (n.includes('birch_log') || n.includes('birch_wood')) return 'birch_log';
  if (n.includes('spruce_log') || n.includes('spruce_wood') || n.includes('dark_oak_log') || n.includes('dark_oak_wood')) return 'spruce_log';
  if (n.includes('jungle_log') || n.includes('jungle_wood') || n.includes('acacia_log') || n.includes('acacia_wood') || n.includes('mangrove_log')) return 'jungle_log';
  if (n.includes('log') || n.includes('wood') || n.includes('stem') || n.includes('hyphae')) return 'log';

  if (n === 'birch_leaves') return 'birch_leaves';
  if (n === 'spruce_leaves' || n === 'dark_oak_leaves') return 'spruce_leaves';
  if (n === 'jungle_leaves' || n === 'acacia_leaves' || n === 'mangrove_leaves' || n === 'azalea_leaves' || n === 'flowering_azalea_leaves') return 'jungle_leaves';
  if (n.includes('leaves')) return 'leaves';

  if (n.includes('birch_')) return 'birch_planks';
  if (n.includes('spruce_') || n.includes('dark_oak_')) return 'spruce_planks';
  if (n.includes('jungle_') || n.includes('acacia_') || n.includes('mangrove_') || n.includes('cherry_')) return 'jungle_planks';
  if (n.includes('planks') || n.includes('oak_') || n.includes('bamboo_') || n.includes('fence') || n.includes('door') || n.includes('trapdoor')) return 'planks';

  if (n === 'bookshelf' || n === 'chiseled_bookshelf' || n === 'lectern') return 'bookshelf';
  if (n === 'crafting_table' || n === 'fletching_table' || n === 'cartography_table' || n === 'smithing_table' || n === 'loom') return 'crafting_table';
  if (n === 'furnace' || n === 'blast_furnace' || n === 'smoker' || n === 'dispenser' || n === 'dropper' || n === 'observer' || n === 'piston' || n === 'sticky_piston') return 'furnace';
  if (n.includes('chest') || n === 'barrel' || n.includes('shulker_box') || n === 'composter' || n === 'beehive' || n === 'bee_nest') return 'chest';
  if (n.includes('bed')) return 'bed';
  if (n === 'tnt') return 'tnt';
  if (n === 'melon') return 'melon';
  if (n === 'pumpkin' || n === 'carved_pumpkin' || n === 'jack_o_lantern' || n === 'hay_block') return 'pumpkin';

  if (n.includes('glass')) return 'glass';
  if (n === 'sea_lantern' || n === 'lantern' || n === 'soul_lantern' || n === 'beacon' || n === 'end_rod') return 'lantern';
  if (n === 'glowstone' || n === 'shroomlight' || n.includes('froglight') || n === 'redstone_lamp' || n === 'magma_block') return 'glow';

  if (n === 'coal_ore' || n === 'deepslate_coal_ore' || n === 'coal_block') return 'coal_ore';
  if (n === 'iron_ore' || n === 'deepslate_iron_ore' || n === 'raw_iron_block') return 'iron_ore';
  if (n === 'gold_ore' || n === 'deepslate_gold_ore' || n === 'nether_gold_ore' || n === 'raw_gold_block') return 'gold_ore';
  if (n === 'diamond_ore' || n === 'deepslate_diamond_ore') return 'diamond_ore';
  if (n === 'emerald_ore' || n === 'deepslate_emerald_ore') return 'emerald_ore';
  if (n === 'lapis_ore' || n === 'deepslate_lapis_ore' || n === 'lapis_block') return 'lapis_ore';
  if (n === 'redstone_ore' || n === 'deepslate_redstone_ore') return 'redstone_ore';
  if (n === 'iron_block' || n === 'anvil' || n === 'chipped_anvil' || n === 'damaged_anvil' || n === 'cauldron' || n === 'hopper') return 'iron_block';
  if (n === 'gold_block' || n === 'bell') return 'gold_block';
  if (n === 'diamond_block') return 'diamond_block';
  if (n === 'emerald_block' || n === 'slime_block') return 'emerald_block';

  if (
    n.includes('white_wool') || n.includes('white_concrete') || n.includes('white_terracotta') ||
    n.includes('quartz') || n === 'calcite' || n === 'bone_block' || n === 'diorite' || n === 'polished_diorite' ||
    n.includes('light_gray_wool') || n.includes('light_gray_concrete')
  ) return 'wool_white';
  if (
    n.includes('red_wool') || n.includes('red_concrete') || n.includes('red_terracotta') ||
    n.includes('pink_wool') || n.includes('pink_concrete') || n === 'redstone_block' || n === 'crimson_planks'
  ) return 'wool_red';
  if (
    n.includes('blue_wool') || n.includes('blue_concrete') || n.includes('blue_terracotta') ||
    n.includes('cyan_wool') || n.includes('cyan_concrete') || n.includes('light_blue_wool') || n.includes('light_blue_concrete') ||
    n.includes('warped_') || n.includes('prismarine')
  ) return 'wool_blue';
  if (
    n.includes('yellow_wool') || n.includes('yellow_concrete') || n.includes('yellow_terracotta') ||
    n.includes('orange_wool') || n.includes('orange_concrete') || n === 'honeycomb_block' || n === 'sponge'
  ) return 'wool_yellow';
  if (n.includes('green_wool') || n.includes('green_concrete') || n.includes('lime_wool') || n.includes('lime_concrete')) return 'leaves';
  if (n.includes('brown_wool') || n.includes('brown_concrete') || n.includes('brown_terracotta')) return 'dirt';
  if (n.includes('black_wool') || n.includes('black_concrete') || n.includes('black_terracotta')) return 'obsidian';
  if (n.includes('purple_wool') || n.includes('purple_concrete') || n.includes('magenta_wool') || n.includes('magenta_concrete') || n.includes('amethyst')) return 'nether_portal';

  if (n === 'obsidian' || n === 'crying_obsidian' || n === 'respawn_anchor' || n === 'enchanting_table') return 'obsidian';
  if (n === 'netherrack' || n === 'crimson_nylium' || n.includes('nether_brick')) return 'netherrack';
  if (n === 'soul_sand' || n === 'soul_soil') return 'soul_sand';
  if (n === 'nether_quartz_ore') return 'nether_quartz_ore';
  if (n === 'nether_portal' || n === 'end_portal' || n === 'end_portal_frame') return 'nether_portal';
  if (n === 'end_stone' || n === 'end_stone_bricks') return 'sandstone';

  if (n.includes('mossy_cobblestone') || n.includes('mossy_stone_brick')) return 'mossy_cobble';
  if (n.includes('cobblestone')) return 'cobble';
  if (n.includes('stone_brick') || n.includes('mud_brick') || n.includes('polished_andesite')) return 'stone_brick';
  if (n.includes('brick') || n.includes('terracotta') || n.includes('copper') || n.includes('granite')) return 'granite';
  if (n.includes('deepslate') || n.includes('blackstone') || n.includes('basalt') || n.includes('tuff') || n.includes('gray_concrete') || n.includes('gray_wool')) return 'deepslate';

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
      version: '2.2.0',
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
  let yOffset = 0; // Subtracted from MC Y so MC ground sits cleanly at VoxelCraft Y=10!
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

  // Stream one 16x16 Minecraft chunk (exposed surface blocks only, Y shifted into VoxelCraft range)
  const streamChunk = (cx, cz, centerY) => {
    if (!bot || !bot.world) return false;
    const key = `${cx},${cz}`;
    if (sentChunks.has(key)) return false;

    const x0 = cx * 16;
    const z0 = cz * 16;
    const probe = bot.blockAt(new Vec3(x0, Math.floor(centerY), z0));
    if (!probe) return false;

    const minY = Math.max(-64, Math.floor(centerY) - 28);
    const maxY = Math.min(319, Math.floor(centerY) + 36);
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

          let exposed = false;
          for (let d = 0; d < 6; d++) {
            const nb = bot.blockAt(new Vec3(wx + dirs[d][0], wy + dirs[d][1], wz + dirs[d][2]));
            if (!nb || isTransparentName(nb.name)) {
              exposed = true;
              break;
            }
          }
          if (exposed) batch.push([wx, wy - yOffset, wz, mapped]);
        }
      }
    }

    if (batch.length > 0) {
      sentChunks.add(key);
      const CHUNK_SEND = 1200;
      for (let i = 0; i < batch.length; i += CHUNK_SEND) {
        safeSend(ws, { type: 'blocks_batch', blocks: batch.slice(i, i + CHUNK_SEND) });
      }
      return true;
    }
    return false;
  };

  const streamNearbyChunks = (maxPerTick = 3) => {
    if (!bot || !bot.entity) return;
    const pcx = Math.floor(bot.entity.position.x / 16);
    const pcz = Math.floor(bot.entity.position.z / 16);
    const py = bot.entity.position.y;
    const coords = [];
    for (let dx = -CHUNK_RADIUS; dx <= CHUNK_RADIUS; dx++) {
      for (let dz = -CHUNK_RADIUS; dz <= CHUNK_RADIUS; dz++) {
        coords.push([pcx + dx, pcz + dz, dx * dx + dz * dz]);
      }
    }
    coords.sort((a, b) => a[2] - b[2]);
    let streamedThisTick = 0;
    for (const [cx, cz] of coords) {
      if (streamedThisTick >= maxPerTick) break;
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
      yOffset = 0;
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

        // Wait briefly (up to 1.2s) for initial spawn chunks to populate before placing player in VoxelCraft
        let attempts = 0;
        const finishSpawn = () => {
          if (!bot || !bot.entity || closed) return;
          const p = bot.entity.position;
          const probe = bot.blockAt(new Vec3(Math.floor(p.x), Math.floor(p.y) - 1, Math.floor(p.z)));
          if (!probe && attempts < 6) {
            attempts++;
            setTimeout(finishSpawn, 200);
            return;
          }

          // Normalize MC ground Y to VoxelCraft Y = 10 so player NEVER clips MAX_Y (48) or falls into void!
          yOffset = Math.floor(p.y) - TARGET_VC_SPAWN_Y;

          safeSend(ws, {
            type: 'connected',
            host,
            port,
            username: bot.username,
            version: bot.version,
            pos: { x: p.x, y: p.y - yOffset, z: p.z },
            yaw: bot.entity.yaw || 0,
            pitch: bot.entity.pitch || 0,
            health: bot.health ?? 20,
            food: bot.food ?? 20,
            gameMode: (bot.game && bot.game.gameMode) || 'survival',
            dimension: (bot.game && bot.game.dimension) || 'overworld'
          });

          // Immediately stream closest 9 chunks right under the player!
          streamNearbyChunks(9);

          if (chunkStreamTimer) clearInterval(chunkStreamTimer);
          chunkStreamTimer = setInterval(() => streamNearbyChunks(3), 250);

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
                y: Number((ep.y - yOffset).toFixed(2)),
                z: Number(ep.z.toFixed(2)),
                yaw: Number((pInfo.entity.yaw || 0).toFixed(2))
              });
            }
            safeSend(ws, { type: 'players', players: list });
          }, 180);
        };

        setTimeout(finishSpawn, 300);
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
          y: newBlock.position.y - yOffset,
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
          const mcY = msg.y + yOffset;
          const dist = bot.entity.position.distanceTo(new Vec3(msg.x, mcY, msg.z));
          if (dist > 0.05 && dist < 8) {
            bot.entity.position.set(msg.x, mcY, msg.z);
          }
        }
      } catch (_) {}
    } else if (msg.type === 'chat' && typeof msg.message === 'string') {
      const txt = msg.message.trim().slice(0, 200);
      if (txt) { try { bot.chat(txt); } catch (_) {} }
    } else if (msg.type === 'scan') {
      sentChunks.clear();
      streamNearbyChunks(9);
    } else if (msg.type === 'dig' && typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
      try {
        const target = bot.blockAt(new Vec3(Math.floor(msg.x), Math.floor(msg.y) + yOffset, Math.floor(msg.z)));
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
  console.log(`VoxelCraft Minecraft Bridge v2.2 listening on port ${PORT} (MC ${DEFAULT_MC_VERSION}, WebSocket path: /bridge)`);
});
