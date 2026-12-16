'use strict';

/**
 * VoxelCraft 3D <-> Real Minecraft Java Server WebSocket Bridge v3.0
 * Full 1-to-1 Overworld Block Parity:
 * - All 16 Wool, Concrete, Terracotta & Carpet colors
 * - Real 3D Stairs, Slabs, Fences, Walls, Doors, Trapdoors, Panes, Iron Bars, Torches
 * - All 9 Overworld Wood species (Oak, Spruce, Birch, Jungle, Acacia, Dark Oak, Cherry, Mangrove, Bamboo)
 * - Full Overworld Stones, Ores, Copper, Quartz, Prismarine, Mud, Crops & Foliage
 * - Auto Y-Origin Normalization + Instant Spawn Chunks
 */

const http = require('http');
const { WebSocketServer } = require('ws');
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const PORT = Number(process.env.PORT || 8081);
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 20);
const DEFAULT_MC_VERSION = process.env.MC_VERSION || '1.21.4';
const CHUNK_RADIUS = 5; // 11x11 chunks = 176x176 blocks (smooth 60 FPS + full horizon)
const TARGET_VC_SPAWN_Y = 10;
const sessions = new Set();

const COLOR_PREFIXES = [
  'light_blue', 'light_gray', 'white', 'orange', 'magenta', 'yellow',
  'lime', 'pink', 'gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'
];

const AIR_OR_TRANSPARENT = new Set([
  'air', 'cave_air', 'void_air', 'water', 'lava', 'bubble_column',
  'glass', 'glass_pane', 'tinted_glass', 'barrier', 'light', 'snow',
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush',
  'torch', 'wall_torch', 'soul_torch', 'soul_wall_torch', 'redstone_torch',
  'lantern', 'soul_lantern', 'vine', 'ladder', 'sugar_cane', 'wheat'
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
    n.includes('chain') || n.includes('torch') || n.includes('web') ||
    n.includes('path') || n.includes('farmland') || n.includes('slime')
  ) return true;
  return false;
}

function mapMcBlockToVoxelCraft(mcName) {
  if (!mcName) return null;
  const n = String(mcName).toLowerCase();

  // Invisible / pure air / non-renderable redstone wires
  if (
    n === 'air' || n === 'cave_air' || n === 'void_air' || n === 'barrier' || n === 'light' ||
    n === 'seagrass' || n === 'tall_seagrass' || n === 'kelp' || n === 'kelp_plant' ||
    n.includes('sign') || n.includes('banner') || n.includes('button') ||
    n.includes('pressure_plate') || n.includes('rail') || n.includes('vine') ||
    n.includes('string') || n.includes('tripwire') || n.includes('redstone_wire') ||
    n.includes('lever') || n.includes('cobweb') || n.includes('lily_pad') ||
    n.includes('mushroom') || n.includes('coral') || n.includes('candle') || n.includes('ladder')
  ) return null;

  // Crossed Foliage, Crops, Saplings & Flowers
  if (n === 'short_grass' || n === 'tall_grass') return 'short_grass';
  if (n === 'fern' || n === 'large_fern' || n === 'dead_bush') return 'fern';
  if (n === 'sugar_cane') return 'sugar_cane';
  if (n === 'wheat' || n === 'carrots' || n === 'potatoes' || n === 'beetroots') return 'wheat';
  if (n.includes('sapling')) return 'oak_sapling';
  if (n === 'poppy' || n === 'rose_bush' || n === 'red_tulip') return 'flower_red';
  if (n === 'dandelion' || n === 'sunflower' || n === 'orange_tulip') return 'flower_yellow';
  if (n === 'cornflower' || n === 'blue_orchid') return 'flower_blue';
  if (n === 'pink_tulip' || n === 'peony' || n === 'lilac' || n === 'allium') return 'flower_pink';
  if (n === 'oxeye_daisy' || n === 'azure_bluet' || n === 'white_tulip' || n === 'lily_of_the_valley') return 'flower_white';

  // Torches & Lanterns
  if (n === 'soul_torch' || n === 'soul_wall_torch') return 'soul_torch';
  if (n.includes('torch')) return 'torch';
  if (n === 'sea_lantern' || n === 'lantern' || n === 'soul_lantern' || n === 'beacon') return 'lantern';

  // Glass Panes & Iron Bars
  if (n.includes('glass_pane')) return 'glass_pane';
  if (n === 'iron_bars' || n === 'chain') return 'iron_bars';
  if (n.includes('glass')) return 'glass';

  // 16 Colors: Wool, Concrete, Terracotta & Carpets (exact 1-to-1!)
  for (let i = 0; i < COLOR_PREFIXES.length; i++) {
    const c = COLOR_PREFIXES[i];
    if (n === c + '_wool') return 'wool_' + c;
    if (n === c + '_concrete' || n === c + '_concrete_powder') return c + '_concrete';
    if (n === c + '_terracotta' || n === c + '_glazed_terracotta') return c + '_terracotta';
    if (n === c + '_carpet') return c + '_carpet';
  }
  if (n === 'terracotta') return 'orange_terracotta';

  // Snow Layer vs Snow Block
  if (n === 'snow') return 'snow_layer';
  if (n === 'snow_block' || n === 'powder_snow') return 'snow';

  // Real 3D Stairs (exact 1-to-1!)
  if (n.endsWith('_stairs')) {
    if (n.startsWith('spruce_')) return 'spruce_stairs';
    if (n.startsWith('birch_')) return 'birch_stairs';
    if (n.startsWith('jungle_')) return 'jungle_stairs';
    if (n.startsWith('acacia_')) return 'acacia_stairs';
    if (n.startsWith('dark_oak_')) return 'dark_oak_stairs';
    if (n.startsWith('cherry_')) return 'cherry_stairs';
    if (n.startsWith('oak_') || n.startsWith('mangrove_') || n.startsWith('bamboo_')) return 'oak_stairs';
    if (n.includes('cobblestone')) return 'cobblestone_stairs';
    if (n.includes('stone_brick') || n.includes('andesite')) return 'stone_brick_stairs';
    if (n.includes('deepslate') || n.includes('blackstone')) return 'deepslate_stairs';
    if (n.includes('quartz') || n.includes('diorite')) return 'quartz_stairs';
    if (n.includes('sandstone')) return 'sandstone_stairs';
    if (n.includes('mud_brick')) return 'mud_brick_stairs';
    if (n.includes('nether_brick')) return 'nether_brick_stairs';
    if (n.includes('brick') || n.includes('copper') || n.includes('granite')) return 'brick_stairs';
    return 'stone_stairs';
  }

  // Real 3D Slabs (exact 1-to-1!)
  if (n.endsWith('_slab')) {
    if (n.startsWith('spruce_')) return 'spruce_slab';
    if (n.startsWith('birch_')) return 'birch_slab';
    if (n.startsWith('jungle_')) return 'jungle_slab';
    if (n.startsWith('acacia_')) return 'acacia_slab';
    if (n.startsWith('dark_oak_')) return 'dark_oak_slab';
    if (n.startsWith('cherry_')) return 'cherry_slab';
    if (n.startsWith('oak_') || n.startsWith('mangrove_') || n.startsWith('bamboo_')) return 'oak_slab';
    if (n === 'smooth_stone_slab') return 'smooth_stone_slab';
    if (n.includes('cobblestone')) return 'cobblestone_slab';
    if (n.includes('stone_brick') || n.includes('andesite')) return 'stone_brick_slab';
    if (n.includes('deepslate') || n.includes('blackstone')) return 'deepslate_slab';
    if (n.includes('quartz') || n.includes('diorite')) return 'quartz_slab';
    if (n.includes('sandstone')) return 'sandstone_slab';
    if (n.includes('mud_brick')) return 'mud_brick_slab';
    if (n.includes('prismarine')) return 'prismarine_slab';
    if (n.includes('nether_brick')) return 'nether_brick_slab';
    if (n.includes('brick') || n.includes('copper') || n.includes('granite')) return 'brick_slab';
    return 'stone_slab';
  }

  // Real 3D Fences & Walls
  if (n.includes('_fence')) {
    if (n.startsWith('spruce_')) return 'spruce_fence';
    if (n.startsWith('birch_')) return 'birch_fence';
    if (n.startsWith('jungle_')) return 'jungle_fence';
    if (n.startsWith('acacia_')) return 'acacia_fence';
    if (n.startsWith('dark_oak_')) return 'dark_oak_fence';
    if (n.startsWith('cherry_')) return 'cherry_fence';
    return 'oak_fence';
  }
  if (n.endsWith('_wall')) {
    if (n.includes('deepslate') || n.includes('blackstone')) return 'deepslate_wall';
    if (n.includes('stone_brick') || n.includes('andesite')) return 'stone_brick_wall';
    return 'cobblestone_wall';
  }

  // Doors & Trapdoors
  if (n.endsWith('_trapdoor')) {
    if (n.startsWith('spruce_') || n.startsWith('dark_oak_')) return 'spruce_trapdoor';
    return 'oak_trapdoor';
  }
  if (n.endsWith('_door')) {
    if (n === 'iron_door') return 'iron_door';
    if (n.startsWith('spruce_') || n.startsWith('dark_oak_')) return 'spruce_door';
    if (n.startsWith('birch_')) return 'birch_door';
    return 'oak_door';
  }

  // Overworld Terrain & Natural Blocks
  if (n === 'grass_block') return 'grass';
  if (n === 'coarse_dirt' || n === 'rooted_dirt') return 'coarse_dirt';
  if (n === 'dirt_path') return 'dirt_path';
  if (n === 'farmland') return 'farmland';
  if (n === 'mycelium') return 'mycelium';
  if (n === 'podzol') return 'podzol';
  if (n === 'moss_block' || n === 'moss_carpet') return 'moss_block';
  if (n === 'dirt') return 'dirt';
  if (n === 'mud') return 'mud';
  if (n === 'packed_mud') return 'packed_mud';
  if (n === 'mud_bricks') return 'mud_bricks';
  if (n === 'bedrock') return 'bedrock';
  if (n === 'water' || n === 'bubble_column') return 'water';
  if (n === 'lava') return 'lava';
  if (n === 'sand' || n === 'suspicious_sand') return 'sand';
  if (n === 'red_sand') return 'red_sand';
  if (n.includes('red_sandstone')) return 'red_sandstone';
  if (n.includes('sandstone')) return 'sandstone';
  if (n === 'gravel' || n === 'suspicious_gravel') return 'gravel';
  if (n === 'clay') return 'clay';
  if (n === 'blue_ice') return 'blue_ice';
  if (n === 'packed_ice') return 'packed_ice';
  if (n === 'ice' || n === 'frosted_ice') return 'ice';
  if (n === 'cactus') return 'cactus';

  // All 9 Wood Species (Logs, Planks, Leaves)
  if (n.includes('birch_log') || n.includes('birch_wood')) return 'birch_log';
  if (n.includes('spruce_log') || n.includes('spruce_wood')) return 'spruce_log';
  if (n.includes('jungle_log') || n.includes('jungle_wood')) return 'jungle_log';
  if (n.includes('acacia_log') || n.includes('acacia_wood')) return 'acacia_log';
  if (n.includes('dark_oak_log') || n.includes('dark_oak_wood')) return 'dark_oak_log';
  if (n.includes('cherry_log') || n.includes('cherry_wood')) return 'cherry_log';
  if (n.includes('mangrove_log') || n.includes('mangrove_wood') || n === 'mangrove_roots') return 'mangrove_log';
  if (n.includes('log') || n.includes('wood') || n.includes('stem') || n.includes('hyphae')) return 'log';

  if (n === 'birch_leaves') return 'birch_leaves';
  if (n === 'spruce_leaves') return 'spruce_leaves';
  if (n === 'jungle_leaves') return 'jungle_leaves';
  if (n === 'acacia_leaves') return 'acacia_leaves';
  if (n === 'dark_oak_leaves') return 'dark_oak_leaves';
  if (n === 'cherry_leaves') return 'cherry_leaves';
  if (n === 'mangrove_leaves') return 'mangrove_leaves';
  if (n.includes('leaves')) return 'leaves';

  if (n === 'birch_planks') return 'birch_planks';
  if (n === 'spruce_planks') return 'spruce_planks';
  if (n === 'jungle_planks') return 'jungle_planks';
  if (n === 'acacia_planks') return 'acacia_planks';
  if (n === 'dark_oak_planks') return 'dark_oak_planks';
  if (n === 'cherry_planks') return 'cherry_planks';
  if (n === 'mangrove_planks') return 'mangrove_planks';
  if (n.includes('bamboo_')) return 'bamboo_planks';
  if (n.includes('planks')) return 'planks';

  // Functional, Decor & Utility
  if (n === 'bookshelf' || n === 'chiseled_bookshelf' || n === 'lectern') return 'bookshelf';
  if (n === 'crafting_table' || n === 'fletching_table' || n === 'cartography_table' || n === 'smithing_table' || n === 'loom') return 'crafting_table';
  if (n === 'furnace' || n === 'blast_furnace' || n === 'smoker' || n === 'dispenser' || n === 'dropper' || n === 'observer' || n === 'piston' || n === 'sticky_piston') return 'furnace';
  if (n === 'barrel') return 'barrel';
  if (n.includes('chest') || n.includes('shulker_box') || n === 'composter' || n === 'beehive' || n === 'bee_nest') return 'chest';
  if (n.includes('anvil')) return 'anvil';
  if (n === 'enchanting_table') return 'enchanting_table';
  if (n === 'jukebox' || n === 'note_block') return 'jukebox';
  if (n.includes('bed')) return 'bed';
  if (n === 'tnt') return 'tnt';
  if (n === 'hay_block') return 'hay_block';
  if (n === 'sponge' || n === 'wet_sponge') return 'sponge';
  if (n === 'melon') return 'melon';
  if (n === 'jack_o_lantern') return 'jack_o_lantern';
  if (n === 'pumpkin' || n === 'carved_pumpkin') return 'pumpkin';
  if (n === 'redstone_lamp') return 'redstone_lamp';
  if (n === 'shroomlight') return 'shroomlight';
  if (n === 'glowstone' || n.includes('froglight') || n === 'magma_block') return 'glow';

  // Ores & Mineral Blocks
  if (n === 'coal_ore' || n === 'deepslate_coal_ore') return 'coal_ore';
  if (n === 'iron_ore' || n === 'deepslate_iron_ore' || n === 'raw_iron_block') return 'iron_ore';
  if (n === 'copper_ore' || n === 'deepslate_copper_ore' || n === 'raw_copper_block') return 'copper_ore';
  if (n === 'gold_ore' || n === 'deepslate_gold_ore' || n === 'nether_gold_ore' || n === 'raw_gold_block') return 'gold_ore';
  if (n === 'diamond_ore' || n === 'deepslate_diamond_ore') return 'diamond_ore';
  if (n === 'emerald_ore' || n === 'deepslate_emerald_ore') return 'emerald_ore';
  if (n === 'lapis_ore' || n === 'deepslate_lapis_ore') return 'lapis_ore';
  if (n === 'redstone_ore' || n === 'deepslate_redstone_ore') return 'redstone_ore';
  if (n === 'coal_block') return 'coal_block';
  if (n === 'iron_block' || n === 'cauldron' || n === 'hopper') return 'iron_block';
  if (n === 'gold_block' || n === 'bell') return 'gold_block';
  if (n === 'diamond_block') return 'diamond_block';
  if (n === 'emerald_block') return 'emerald_block';
  if (n === 'lapis_block') return 'lapis_block';
  if (n === 'redstone_block') return 'redstone_block';
  if (n === 'amethyst_block' || n === 'budding_amethyst') return 'amethyst_block';
  if (n === 'slime_block') return 'slime_block';
  if (n === 'honeycomb_block' || n === 'honey_block') return 'honeycomb_block';
  if (n.includes('oxidized_copper') || n.includes('oxidized_cut_copper')) return 'oxidized_copper';
  if (n.includes('weathered_copper') || n.includes('weathered_cut_copper') || n.includes('exposed_copper')) return 'weathered_copper';
  if (n.includes('cut_copper')) return 'cut_copper';
  if (n.includes('copper')) return 'copper_block';

  // Overworld & Nether Stones
  if (n === 'smooth_stone') return 'smooth_stone';
  if (n === 'polished_andesite') return 'polished_andesite';
  if (n === 'andesite') return 'andesite';
  if (n === 'polished_diorite') return 'polished_diorite';
  if (n === 'diorite') return 'diorite';
  if (n === 'polished_granite') return 'polished_granite';
  if (n === 'granite') return 'granite';
  if (n === 'tuff' || n.includes('tuff')) return 'tuff';
  if (n === 'calcite' || n === 'bone_block') return 'calcite';
  if (n === 'dripstone_block' || n === 'pointed_dripstone') return 'dripstone_block';
  if (n === 'basalt' || n === 'polished_basalt' || n === 'smooth_basalt') return 'basalt';
  if (n.includes('blackstone')) return 'blackstone';
  if (n === 'cobbled_deepslate') return 'cobbled_deepslate';
  if (n.includes('deepslate_brick') || n.includes('deepslate_tile') || n === 'polished_deepslate') return 'deepslate_bricks';
  if (n.includes('deepslate')) return 'deepslate';
  if (n === 'quartz_bricks') return 'quartz_bricks';
  if (n.includes('quartz')) return 'quartz_block';
  if (n === 'dark_prismarine') return 'dark_prismarine';
  if (n.includes('prismarine')) return 'prismarine';
  if (n === 'mossy_cobblestone' || n === 'mossy_stone_bricks') return 'mossy_cobble';
  if (n === 'cobblestone') return 'cobble';
  if (n.includes('stone_brick')) return 'stone_brick';
  if (n === 'bricks') return 'brick';
  if (n === 'obsidian' || n === 'crying_obsidian' || n === 'respawn_anchor') return 'obsidian';
  if (n.includes('nether_brick')) return 'nether_bricks';
  if (n === 'netherrack' || n === 'crimson_nylium') return 'netherrack';
  if (n === 'soul_sand' || n === 'soul_soil') return 'soul_sand';
  if (n === 'nether_quartz_ore') return 'nether_quartz_ore';
  if (n === 'nether_portal' || n === 'end_portal' || n === 'end_portal_frame') return 'nether_portal';
  if (n.includes('end_stone')) return 'end_stone';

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
      version: '3.0.0',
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
  let hologramTimer = null;
  let invSyncTimer = null;
  let lastHologramSig = '';
  let lastScoreboardSig = '';
  let lastInvSig = '';

  const COLOR_TO_CODE = {
    black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3',
    dark_red: '4', dark_purple: '5', gold: '6', gray: '7',
    dark_gray: '8', blue: '9', green: 'a', aqua: 'b',
    red: 'c', light_purple: 'd', yellow: 'e', white: 'f'
  };

  function normalizeLegacyHex(str) {
    if (!str) return '';
    // Convert Spigot §x§R§R§G§G§B§B -> &#RRGGBB so client renders true 24-bit RGB gradients!
    return String(str).replace(/[§&]x([§&][0-9a-f]){6}/gi, (m) => {
      const hex = m.replace(/[§&]x/i, '').replace(/[§&]/g, '');
      return '&#' + hex;
    });
  }

  function componentToLegacy(comp) {
    if (comp === null || comp === undefined) return '';
    if (typeof comp === 'string') {
      const s = comp.trim();
      if (s.startsWith('{') || s.startsWith('[')) {
        try { return componentToLegacy(JSON.parse(s)); } catch (_) {}
      }
      return normalizeLegacyHex(comp);
    }
    if (typeof comp === 'number' || typeof comp === 'boolean') return String(comp);
    if (Array.isArray(comp)) return comp.map(componentToLegacy).join('');
    if (typeof comp === 'object') {
      if (comp.value !== undefined && comp.type !== undefined) return componentToLegacy(comp.value);
      let prefix = '';
      const rawCol = comp.color && (typeof comp.color === 'string' ? comp.color : comp.color.value);
      if (rawCol) {
        const cStr = String(rawCol).trim();
        if (/^#[0-9a-f]{6}$/i.test(cStr)) prefix += '&' + cStr;
        else if (COLOR_TO_CODE[cStr.toLowerCase()]) prefix += '§' + COLOR_TO_CODE[cStr.toLowerCase()];
      }
      if (comp.bold === true || (comp.bold && comp.bold.value === 1)) prefix += '§l';
      if (comp.italic === true || (comp.italic && comp.italic.value === 1)) prefix += '§o';
      if (comp.underlined === true || (comp.underlined && comp.underlined.value === 1)) prefix += '§n';
      const rawText = typeof comp.text === 'string' ? comp.text : (comp.text && typeof comp.text.value === 'string' ? comp.text.value : '');
      let out = prefix + normalizeLegacyHex(rawText);
      if (typeof comp.translate === 'string' && !rawText) out = prefix + comp.translate;
      const extras = comp.extra && (Array.isArray(comp.extra) ? comp.extra : (comp.extra.value && Array.isArray(comp.extra.value.value) ? comp.extra.value.value : null));
      if (Array.isArray(extras)) out += extras.map(componentToLegacy).join('');
      return out;
    }
    return '';
  }

  function extractEntityHologramText(ent) {
    if (!ent) return '';
    const meta = ent.metadata;
    if (Array.isArray(meta)) {
      // MC 1.19.4 - 1.21.11 text_display entity stores text component in metadata (usually index 22 or 23)
      if (ent.name === 'text_display' || ent.displayName === 'Text Display') {
        for (let i = 20; i < meta.length; i++) {
          if (meta[i] !== undefined && meta[i] !== null) {
            const t = componentToLegacy(meta[i]).trim();
            if (t && t.length > 0 && !/^\d+(\.\d+)?$/.test(t)) return t;
          }
        }
      }
      // Armor stand / NPC custom name is at metadata index 2
      if (meta[2] !== undefined && meta[2] !== null) {
        const t = componentToLegacy(meta[2]).trim();
        if (t) return t;
      }
    }
    if (ent.customName) return componentToLegacy(ent.customName).trim();
    return '';
  }

  const lastHologramById = new Map();

  function sendHologramsSnapshot() {
    if (!bot || !bot.entity || !bot.entities) return;
    const px = bot.entity.position.x, pz = bot.entity.position.z;
    const seenIds = new Set();
    const updated = [];
    for (const ent of Object.values(bot.entities)) {
      if (!ent || !ent.position || ent.id === bot.entity.id) continue;
      const dx = ent.position.x - px, dz = ent.position.z - pz;
      if (dx * dx + dz * dz > 84 * 84) continue;
      const n = String(ent.name || '').toLowerCase();
      if (n === 'text_display' || n === 'armor_stand' || n === 'area_effect_cloud' || ent.metadata?.[2]) {
        const txt = extractEntityHologramText(ent);
        const plain = txt.replace(/&#[0-9a-f]{6}/gi, '').replace(/[§&][0-9a-fk-or]/gi, '').trim();
        if (plain.length > 0) {
          const yAdj = n === 'armor_stand' ? 2.05 : (n === 'text_display' ? 0.15 : 1.1);
          const item = {
            id: ent.id,
            x: Number(ent.position.x.toFixed(2)),
            y: Number((ent.position.y - yOffset + yAdj).toFixed(2)),
            z: Number(ent.position.z.toFixed(2)),
            text: txt.slice(0, 320)
          };
          seenIds.add(ent.id);
          const sig = `${item.x}|${item.y}|${item.z}|${item.text}`;
          if (lastHologramById.get(ent.id) !== sig) {
            lastHologramById.set(ent.id, sig);
            updated.push(item);
          }
        }
      }
    }
    const removed = [];
    for (const oldId of Array.from(lastHologramById.keys())) {
      if (!seenIds.has(oldId)) {
        lastHologramById.delete(oldId);
        removed.push(oldId);
      }
    }
    if (updated.length > 0 || removed.length > 0) {
      safeSend(ws, { type: 'holograms_delta', updated, removed });
    }
  }

  // === Raw MC 1.21.11 Scoreboard + Teams Tracker (TAB / FastBoard / Paper / Spigot) ===
  const sbObjectives = new Map(); // name -> { title, scores: Map(entry -> { value, displayName, hideScore }) }
  const sbTeams = new Map();      // teamName -> { prefix, suffix, players: Set }
  const sbPlayerTeam = new Map(); // entryName -> teamName
  let sbSidebarName = '';

  function resolveTeamEntryText(entryName) {
    const tName = sbPlayerTeam.get(entryName);
    if (tName) {
      const tm = sbTeams.get(tName);
      if (tm) {
        const pfx = tm.prefix || '';
        const sfx = tm.suffix || '';
        const combined = (pfx + entryName + sfx).trim();
        if (combined) return combined;
      }
    }
    // Also check Mineflayer bot.teamMap if available
    if (bot && bot.teamMap && bot.teamMap[entryName]) {
      const tm = bot.teamMap[entryName];
      const pfx = componentToLegacy(tm.prefix || '');
      const sfx = componentToLegacy(tm.suffix || '');
      const combined = (pfx + entryName + sfx).trim();
      if (combined) return combined;
    }
    return componentToLegacy(entryName || '').trim();
  }

  function sendScoreboardSnapshot() {
    let title = '';
    let lines = [];

    // 1. Primary: Raw MC 1.21.11 protocol tracker (supports TAB, FastBoard, FeatherBoard, number_format, HEX RGB)
    const rawObj = sbSidebarName ? sbObjectives.get(sbSidebarName) : null;
    if (rawObj && rawObj.scores.size > 0) {
      title = rawObj.title || sbSidebarName;
      const entries = Array.from(rawObj.scores.entries()).map(([entryName, info]) => {
        const text = info.displayName
          ? componentToLegacy(info.displayName).trim()
          : resolveTeamEntryText(entryName);
        return {
          text: text || ' ',
          value: typeof info.value === 'number' ? info.value : 0,
          hideScore: Boolean(info.hideScore)
        };
      });
      entries.sort((a, b) => b.value - a.value);
      lines = entries.slice(0, 15);
    }

    // 2. Fallback: Mineflayer bot.scoreboard (sidebar or slot '1')
    if ((!lines.length) && bot && bot.scoreboard) {
      const sb = bot.scoreboard.sidebar || bot.scoreboard['1'] || bot.scoreboard[1];
      if (sb) {
        title = componentToLegacy(sb.title || sb.name || '').trim();
        const items = Array.isArray(sb.items) ? sb.items : Object.values(sb.itemsMap || {});
        lines = items
          .slice()
          .sort((a, b) => (b.value || 0) - (a.value || 0))
          .slice(0, 15)
          .map((it) => {
            const rawDisp = it.displayName ? componentToLegacy(it.displayName).trim() : '';
            const resolved = rawDisp || resolveTeamEntryText(it.name || '');
            return {
              text: resolved || ' ',
              value: typeof it.value === 'number' ? it.value : 0,
              hideScore: false
            };
          });
      }
    }

    if (!lines.length) {
      if (lastScoreboardSig !== '') {
        lastScoreboardSig = '';
        safeSend(ws, { type: 'scoreboard', title: '', lines: [] });
      }
      return;
    }
    const payload = { type: 'scoreboard', title, lines };
    const sig = JSON.stringify(payload);
    if (sig !== lastScoreboardSig) {
      lastScoreboardSig = sig;
      safeSend(ws, payload);
    }
  }

  function sendInventorySnapshot() {
    if (!bot || !bot.inventory || !Array.isArray(bot.inventory.slots)) return;
    const hotbar = [];
    for (let i = 36; i <= 44; i++) {
      const it = bot.inventory.slots[i];
      hotbar.push(it ? { id: mapMcBlockToVoxelCraft(it.name) || it.name, name: it.displayName || it.name, count: it.count || 1 } : null);
    }
    const main = [];
    for (let i = 9; i <= 35; i++) {
      const it = bot.inventory.slots[i];
      if (it) main.push({ id: mapMcBlockToVoxelCraft(it.name) || it.name, name: it.displayName || it.name, count: it.count || 1 });
    }
    const sig = JSON.stringify({ hotbar, main });
    if (sig !== lastInvSig) {
      lastInvSig = sig;
      safeSend(ws, { type: 'inventory_sync', hotbar, main });
    }
  }
  let closed = false;
  let yOffset = 0;
  const sentChunks = new Set();
  sessions.add(ws);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    sessions.delete(ws);
    if (playerTimer) { clearInterval(playerTimer); playerTimer = null; }
    if (chunkStreamTimer) { clearInterval(chunkStreamTimer); chunkStreamTimer = null; }
    if (hologramTimer) { clearInterval(hologramTimer); hologramTimer = null; }
    if (invSyncTimer) { clearInterval(invSyncTimer); invSyncTimer = null; }
    sentChunks.clear();
    if (bot) {
      try { bot.quit('VoxelCraft client disconnected'); } catch (_) {}
      try { bot.end(); } catch (_) {}
      bot = null;
    }
  };

  function packBlockMeta(blk) {
    if (!blk || !blk.name) return 0;
    const n = blk.name;
    if (!n.includes('stairs') && !n.includes('slab') && !n.includes('door') && !n.includes('ladder')) return 0;
    let props = null;
    try { props = typeof blk.getProperties === 'function' ? blk.getProperties() : null; } catch (_) {}
    if (!props) return 0;
    let meta = 0;
    if (props.facing === 'south') meta |= 1;
    else if (props.facing === 'east') meta |= 2;
    else if (props.facing === 'west') meta |= 3;
    if (props.half === 'top' || props.type === 'top') meta |= 4;
    if (props.type === 'double' || props.open === true || props.open === 'true') meta |= 8;
    return meta;
  }

  const streamChunk = (cx, cz, centerY) => {
    if (!bot || !bot.world) return false;
    const key = `${cx},${cz}`;
    if (sentChunks.has(key)) return false;

    const x0 = cx * 16;
    const z0 = cz * 16;
    const col = bot.world && typeof bot.world.getColumn === 'function' ? bot.world.getColumn(cx, cz) : null;
    if (!col) {
      const probe = bot.blockAt(new Vec3(x0, Math.floor(centerY), z0));
      if (!probe) return false;
    }

    const minY = Math.max(-64, Math.floor(centerY) - 36);
    const maxY = Math.min(319, Math.floor(centerY) + 48);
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
          if (exposed) {
            const meta = packBlockMeta(blk);
            if (meta > 0) batch.push([wx, wy - yOffset, wz, mapped, meta]);
            else batch.push([wx, wy - yOffset, wz, mapped]);
          }
        }
      }
    }

    if (batch.length > 0) {
      sentChunks.add(key);
      const CHUNK_SEND = 1600;
      for (let i = 0; i < batch.length; i += CHUNK_SEND) {
        safeSend(ws, { type: 'blocks_batch', blocks: batch.slice(i, i + CHUNK_SEND) });
      }
      return true;
    }
    return false;
  };

  const streamNearbyChunks = (maxPerTick = 2) => {
    if (!bot || !bot.entity) return;
    if (ws.bufferedAmount && ws.bufferedAmount > 512 * 1024) return; // Prevent mobile lag flood!
    const pcx = Math.floor(bot.entity.position.x / 16);
    const pcz = Math.floor(bot.entity.position.z / 16);
    const py = bot.entity.position.y;
    // Evict far chunks from sentChunks so walking forward streams new chunks endlessly!
    for (const sk of Array.from(sentChunks)) {
      const [scx, scz] = sk.split(',').map(Number);
      if (Math.abs(scx - pcx) > CHUNK_RADIUS + 2 || Math.abs(scz - pcz) > CHUNK_RADIUS + 2) {
        sentChunks.delete(sk);
      }
    }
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

          streamNearbyChunks(4);
          if (chunkStreamTimer) clearInterval(chunkStreamTimer);
          chunkStreamTimer = setInterval(() => streamNearbyChunks(2), 120);
          // Re-verify spawn 3x3 chunks after 1.6s so late-arriving Paper chunks NEVER leave a hole in the spawn floor!
          setTimeout(() => {
            if (!bot || !bot.entity || closed) return;
            const pcx = Math.floor(bot.entity.position.x / 16);
            const pcz = Math.floor(bot.entity.position.z / 16);
            for (let dx = -1; dx <= 1; dx++) {
              for (let dz = -1; dz <= 1; dz++) {
                sentChunks.delete(`${pcx + dx},${pcz + dz}`);
              }
            }
          }, 1600);
          if (hologramTimer) clearInterval(hologramTimer);
          let sbTick = 0;
          hologramTimer = setInterval(() => {
            try { sendHologramsSnapshot(); } catch (_) {}
            if (++sbTick % 3 === 0) { try { sendScoreboardSnapshot(); } catch (_) {} }
          }, 180);
          if (invSyncTimer) clearInterval(invSyncTimer);
          invSyncTimer = setInterval(() => {
            try { sendInventorySnapshot(); } catch (_) {}
          }, 900);
          setTimeout(() => {
            try { sendHologramsSnapshot(); } catch (_) {}
            try { sendScoreboardSnapshot(); } catch (_) {}
            try { sendInventorySnapshot(); } catch (_) {}
          }, 800);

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

      // === MINECRAFT 1.21.11 SERVER PLUGIN HOOKS (Scoreboard, BossBar, Title, ActionBar, Chest GUI, Teleport) ===
      bot.on('scoreboardCreated', () => { try { sendScoreboardSnapshot(); } catch (_) {} });
      bot.on('scoreboardTitleChanged', () => { try { sendScoreboardSnapshot(); } catch (_) {} });
      bot.on('scoreUpdated', () => { try { sendScoreboardSnapshot(); } catch (_) {} });
      bot.on('scoreRemoved', () => { try { sendScoreboardSnapshot(); } catch (_) {} });
      bot.on('scoreboardPosition', () => { try { sendScoreboardSnapshot(); } catch (_) {} });

      // Raw MC 1.21.11 protocol hooks for TAB / FastBoard / Paper Scoreboards + Teams
      if (bot._client && typeof bot._client.on === 'function') {
        bot._client.on('scoreboard_objective', (pkt) => {
          try {
            if (!pkt || !pkt.name) return;
            const action = Number(pkt.action);
            if (action === 1) {
              sbObjectives.delete(pkt.name);
              if (sbSidebarName === pkt.name) sbSidebarName = '';
            } else {
              let obj = sbObjectives.get(pkt.name);
              if (!obj) { obj = { title: '', scores: new Map(), blankFormat: false }; sbObjectives.set(pkt.name, obj); }
              const rawTitle = pkt.displayText !== undefined ? pkt.displayText : pkt.display_text;
              if (rawTitle !== undefined) obj.title = componentToLegacy(rawTitle).trim();
              if (pkt.number_format === 0 || pkt.styling === 0) obj.blankFormat = true;
            }
            sendScoreboardSnapshot();
          } catch (_) {}
        });

        bot._client.on('scoreboard_display_objective', (pkt) => {
          try {
            if (!pkt) return;
            const pos = pkt.position;
            if (pos === 1 || pos === 'sidebar' || pos === '1') {
              sbSidebarName = pkt.name || '';
              sendScoreboardSnapshot();
            }
          } catch (_) {}
        });

        const handleScorePacket = (pkt) => {
          try {
            if (!pkt) return;
            const objName = pkt.scoreName || pkt.objective_name || pkt.objectiveName;
            const entry = pkt.itemName || pkt.entity_name || pkt.entityName;
            if (!objName || !entry) return;
            let obj = sbObjectives.get(objName);
            if (!obj) { obj = { title: objName, scores: new Map(), blankFormat: false }; sbObjectives.set(objName, obj); }
            if (pkt.action === 1) {
              obj.scores.delete(entry);
            } else {
              const hideScore = obj.blankFormat || pkt.number_format === 0 || pkt.styling === 0;
              obj.scores.set(entry, {
                value: typeof pkt.value === 'number' ? pkt.value : 0,
                displayName: pkt.display_name || pkt.displayName || null,
                hideScore
              });
            }
            if (objName === sbSidebarName || !sbSidebarName) {
              if (!sbSidebarName && obj.scores.size > 0) sbSidebarName = objName;
              sendScoreboardSnapshot();
            }
          } catch (_) {}
        };
        bot._client.on('scoreboard_score', handleScorePacket);
        bot._client.on('update_score', handleScorePacket);

        bot._client.on('reset_score', (pkt) => {
          try {
            if (!pkt) return;
            const entry = pkt.entity_name || pkt.entityName || pkt.itemName;
            const objName = pkt.objective_name || pkt.objectiveName || pkt.scoreName;
            if (!entry) return;
            if (objName) {
              const obj = sbObjectives.get(objName);
              if (obj) obj.scores.delete(entry);
            } else {
              for (const obj of sbObjectives.values()) obj.scores.delete(entry);
            }
            sendScoreboardSnapshot();
          } catch (_) {}
        });

        bot._client.on('teams', (pkt) => {
          try {
            if (!pkt || !pkt.team) return;
            const mode = Number(pkt.mode);
            if (mode === 1) {
              const old = sbTeams.get(pkt.team);
              if (old) { for (const p of old.players) sbPlayerTeam.delete(p); }
              sbTeams.delete(pkt.team);
            } else {
              let tm = sbTeams.get(pkt.team);
              if (!tm) { tm = { prefix: '', suffix: '', players: new Set() }; sbTeams.set(pkt.team, tm); }
              if (mode === 0 || mode === 2) {
                if (pkt.prefix !== undefined) tm.prefix = componentToLegacy(pkt.prefix);
                if (pkt.suffix !== undefined) tm.suffix = componentToLegacy(pkt.suffix);
              }
              if ((mode === 0 || mode === 3) && Array.isArray(pkt.players)) {
                for (const p of pkt.players) { tm.players.add(p); sbPlayerTeam.set(p, pkt.team); }
              }
              if (mode === 4 && Array.isArray(pkt.players)) {
                for (const p of pkt.players) { tm.players.delete(p); if (sbPlayerTeam.get(p) === pkt.team) sbPlayerTeam.delete(p); }
              }
            }
            if (sbSidebarName) sendScoreboardSnapshot();
          } catch (_) {}
        });
      }

      bot.on('bossBarCreated', (bar) => {
        if (!bar) return;
        safeSend(ws, { type: 'bossbar', action: 'set', id: String(bar.entityUUID || bar.id || 'main'), title: componentToLegacy(bar.title), health: typeof bar.health === 'number' ? bar.health : 1, color: bar.color || 'purple' });
      });
      bot.on('bossBarUpdated', (bar) => {
        if (!bar) return;
        safeSend(ws, { type: 'bossbar', action: 'set', id: String(bar.entityUUID || bar.id || 'main'), title: componentToLegacy(bar.title), health: typeof bar.health === 'number' ? bar.health : 1, color: bar.color || 'purple' });
      });
      bot.on('bossBarDeleted', (bar) => {
        if (!bar) return;
        safeSend(ws, { type: 'bossbar', action: 'remove', id: String(bar.entityUUID || bar.id || 'main') });
      });

      bot.on('title', (text, type) => {
        safeSend(ws, { type: 'title', kind: type || 'title', text: componentToLegacy(text) });
      });
      bot.on('actionBar', (jsonMsg) => {
        const txt = componentToLegacy(jsonMsg).trim();
        if (txt) safeSend(ws, { type: 'actionbar', text: txt });
      });
      if (bot._client) {
        bot._client.on('set_title_text', (pkt) => {
          const t = componentToLegacy(pkt && pkt.text).trim();
          if (t) safeSend(ws, { type: 'title', kind: 'title', text: t });
        });
        bot._client.on('set_title_subtitle', (pkt) => {
          const t = componentToLegacy(pkt && pkt.text).trim();
          if (t) safeSend(ws, { type: 'title', kind: 'subtitle', text: t });
        });
        bot._client.on('action_bar', (pkt) => {
          const t = componentToLegacy(pkt && pkt.text).trim();
          if (t) safeSend(ws, { type: 'actionbar', text: t });
        });
      }

      bot.on('windowOpen', (win) => {
        if (!win) return;
        const slots = [];
        const maxSlots = Math.min(win.inventoryStart || 54, (win.slots || []).length);
        for (let i = 0; i < maxSlots; i++) {
          const it = win.slots[i];
          if (it) {
            slots.push({
              slot: i,
              id: mapMcBlockToVoxelCraft(it.name) || it.name,
              name: componentToLegacy(it.customName || it.displayName || it.name),
              count: it.count || 1
            });
          }
        }
        safeSend(ws, {
          type: 'plugin_gui_open',
          title: componentToLegacy(win.title || 'Server Menu'),
          slotCount: maxSlots,
          slots
        });
      });
      bot.on('windowClose', () => {
        safeSend(ws, { type: 'plugin_gui_close' });
      });

      bot.on('forcedMove', () => {
        if (!bot || !bot.entity) return;
        const p = bot.entity.position;
        sentChunks.clear();
        safeSend(ws, {
          type: 'teleport',
          x: Number(p.x.toFixed(2)),
          y: Number((p.y - yOffset).toFixed(2)),
          z: Number(p.z.toFixed(2))
        });
        setTimeout(() => streamNearbyChunks(16), 150);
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
    } else if (msg.type === 'plugin_gui_click' && typeof msg.slot === 'number') {
      try {
        if (bot.currentWindow) bot.clickWindow(msg.slot, msg.rightClick ? 1 : 0, 0).catch(() => {});
      } catch (_) {}
    } else if (msg.type === 'plugin_gui_close') {
      try {
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
      } catch (_) {}
    } else if (msg.type === 'select_slot' && typeof msg.slot === 'number') {
      try {
        bot.setQuickBarSlot(Math.max(0, Math.min(8, Math.floor(msg.slot))));
      } catch (_) {}
    } else if (msg.type === 'use_item') {
      try {
        bot.activateItem();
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
  console.log(`VoxelCraft Minecraft Bridge v3.0 listening on port ${PORT} (MC ${DEFAULT_MC_VERSION}, WebSocket path: /bridge)`);
});