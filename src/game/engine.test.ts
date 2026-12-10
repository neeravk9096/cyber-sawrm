import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadCyberSwarmClasses() {
  const htmlPath = path.resolve(process.cwd(), 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'index.html must contain an inline <script> block');

  const store = new Map<string, string>();
  const mockWindow: Record<string, unknown> = {
    __CYBER_SWARM_NO_BOOT__: true,
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    location: { search: '' },
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
    },
    addEventListener: () => {},
  };

  const sandbox = {
    window: mockWindow,
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      body: { dataset: {} },
    },
    performance: { now: () => 0 },
    Math,
    Date,
    Set,
    Map,
    Array,
    Number,
    String,
    Boolean,
    Object,
    JSON,
    URLSearchParams,
    requestAnimationFrame: () => 1,
  };

  vm.runInNewContext(match[1], sandbox);
  const classes = mockWindow.CyberSwarmClasses as Record<string, any>;
  assert.ok(classes, 'CyberSwarmClasses should be exposed on window');
  return { classes, store };
}

test('formatTime and xpNeededForLevel scale cleanly', () => {
  const { classes } = loadCyberSwarmClasses();
  assert.equal(classes.formatTime(0), '00:00');
  assert.equal(classes.formatTime(65), '01:05');
  assert.equal(classes.formatTime(600), '10:00');
  assert.ok(classes.xpNeededForLevel(2) > classes.xpNeededForLevel(1));
  assert.ok(classes.xpNeededForLevel(5) > classes.xpNeededForLevel(2));
});

test('Player movement, damage invulnerability, magnet scaling, and XP level-up', () => {
  const { classes } = loadCyberSwarmClasses();
  const player = new classes.Player();
  const particles = new classes.ParticleSystem();

  // Move diagonally and verify clamping and displacement
  for (let i = 0; i < 20; i++) {
    player.update(0.05, 1, 0, particles);
  }
  assert.ok(player.x > 100, 'Player should move east when moveX = 1');

  // Taking damage applies invulnerability window
  assert.equal(player.takeDamage(25), true);
  assert.equal(player.hp, 75);
  assert.equal(player.takeDamage(25), false, 'Immediate second hit blocked by i-frames');

  // Magnet & Speed Boosters module increases pickup radius, speed, and max HP
  const basePickup = player.pickupRadius;
  const baseSpeed = player.getMoveSpeed();
  player.applyMagnetLevel(3);
  assert.ok(player.pickupRadius > basePickup);
  assert.ok(player.getMoveSpeed() > baseSpeed);
  assert.ok(player.maxHp > 100);

  // XP level up
  const needed = player.xpToNext;
  assert.equal(player.addXp(needed - 1), false);
  assert.equal(player.addXp(2), true);
  assert.equal(player.level, 2);
});

test('WeaponSystem offers 3 unique upgrades and fires all 4 active weapons', () => {
  const { classes } = loadCyberSwarmClasses();
  const player = new classes.Player();
  const weapons = new classes.WeaponSystem();
  const enemies = new classes.EnemyManager();
  const particles = new classes.ParticleSystem();
  const audio = new classes.AudioEngine();

  // Draft returns 3 distinct options
  const draft = weapons.getUpgradeChoices(3);
  assert.equal(draft.length, 3);
  assert.equal(new Set(draft.map((c: any) => c.id)).size, 3);

  // Unlock all 5 modules
  weapons.upgrade('blades', player);
  weapons.upgrade('lightning', player);
  weapons.upgrade('missiles', player);
  weapons.upgrade('magnet', player);
  assert.equal(weapons.getLevel('blades'), 1);
  assert.equal(weapons.getLevel('lightning'), 1);
  assert.equal(weapons.getLevel('missiles'), 1);
  assert.equal(weapons.getLevel('magnet'), 1);

  // Spawn enemies within range and step simulation
  enemies.spawnEnemy('swarmer', 90, 0, classes.DIFFICULTIES.standard, 10);
  enemies.spawnEnemy('tank', 140, 20, classes.DIFFICULTIES.standard, 10);
  enemies.spawnEnemy('sniper', 180, -30, classes.DIFFICULTIES.standard, 10);

  let kills = 0;
  const callbacks = {
    onEnemyKill: () => {
      kills++;
    },
    addShake: () => {},
    addHitstop: () => {},
  };

  weapons.cooldowns.plasma = 0;
  weapons.cooldowns.lightning = 0;
  weapons.cooldowns.missiles = 0;
  weapons.update(0.05, player, enemies, particles, audio, callbacks);

  assert.ok(weapons.projectiles.length >= 1, 'Plasma rifle should spawn projectiles');
  assert.ok(weapons.missiles.length >= 2, 'Homing missiles should launch salvo');
  assert.ok(particles.beams.length >= 1, 'Chain lightning should spawn jagged beams');
  assert.ok(kills >= 1 || enemies.enemies.some((e: any) => e.hp < e.maxHp), 'Weapons should deal damage');
});

test('EnemyManager spawns 2-minute mini-bosses with telegraphed hazard zones and drops XP on kill', () => {
  const { classes } = loadCyberSwarmClasses();
  const player = new classes.Player();
  const enemies = new classes.EnemyManager();
  const particles = new classes.ParticleSystem();
  const audio = new classes.AudioEngine();

  let bannerText = '';
  let killed = 0;
  const callbacks = {
    onBanner: (t: string) => {
      bannerText = t;
    },
    onEnemyKill: () => {
      killed++;
    },
    onPlayerHit: () => {},
    onXpPickup: () => {},
    addShake: () => {},
    addHitstop: () => {},
  };

  // Passing 120s triggers Mini-Boss #1
  enemies.update(0.05, 121, player, classes.DIFFICULTIES.standard, particles, audio, callbacks, false);
  assert.ok(enemies.activeBoss, 'Mini-boss should spawn at 2:00');
  assert.ok(bannerText.includes('DREADNOUGHT'), 'Boss deployment banner should trigger');

  // Trigger boss telegraph attack pattern 0 (orbital hazard zones)
  enemies.activeBoss.aiTimer = 0;
  enemies.update(0.05, 122, player, classes.DIFFICULTIES.standard, particles, audio, callbacks, false);
  assert.ok(enemies.hazards.length >= 3, 'Boss should create telegraphed ground hazard zones');

  // Killing the boss drops gold XP cores and a med-pack
  const boss = enemies.activeBoss;
  enemies.damageEnemy(boss, boss.maxHp + 100, 0, 0, '#fff', particles, callbacks, true);
  assert.equal(killed, 1);
  assert.equal(enemies.bossesCleared, 1);
  assert.equal(enemies.activeBoss, null);
  assert.ok(enemies.xpGems.length >= 8, 'Boss should shower gold XP crystals');
  assert.ok(enemies.medPacks.length >= 1, 'Boss should drop med-nanite repair pack');
});

test('localStorage high-score persistence saves and retains best run records', () => {
  const { classes } = loadCyberSwarmClasses();
  const initial = classes.loadRecords();
  assert.equal(initial.bestScore, 0);

  const first = classes.saveRecords({ score: 1250, time: 185, kills: 64 });
  assert.equal(first.isNewHigh, true);
  assert.equal(first.records.bestScore, 1250);

  const lower = classes.saveRecords({ score: 800, time: 210, kills: 40 });
  assert.equal(lower.isNewHigh, false);
  assert.equal(lower.records.bestScore, 1250);
  assert.equal(lower.records.bestTime, 210);
  assert.equal(lower.records.bestKills, 64);

  const reloaded = classes.loadRecords();
  assert.equal(reloaded.bestScore, 1250);
  assert.equal(reloaded.bestTime, 210);
});
