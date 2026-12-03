import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateBuildMatchResult, STATS } from '../tgcloud/lib/build/scoring.js';
import { cb, parseCb, matchKv, challengeKv } from '../tgcloud/lib/build/keyboards.js';
import { getNextEligiblePlayer, unfilledSlots, isComplete } from '../tgcloud/lib/build/scheduling.js';
import { chooseAiStat, shouldPass } from '../tgcloud/lib/build/ai.js';
import { normalizeCharacter, normalizeRarity, isIntStat, getPlayableCharacter, scanPool } from '../tgcloud/lib/build/characters.js';

const A = (pid, k, v, cid = 'c', name = 'C') => ({ player_id: pid, stat_key: k, assigned_value: v, character_id: cid, character_name: name });
const full = (pid, v) => STATS.map(k => A(pid, k, v));

// ---------- scoring ----------
test('total=sum; average=total/5; higher wins', () => {
  const r = calculateBuildMatchResult([...full(1, 80), ...full(2, 70)], 1, 2, {});
  assert.equal(r.p1_total, 400); assert.equal(r.p1_average, 80); assert.equal(r.p2_total, 350); assert.equal(r.winner, 1); assert.equal(r.draw, false);
});
test('exact stable tie -> DRAW; no random tie-break', () => {
  const r = calculateBuildMatchResult([...full(1, 80), ...full(2, 80)], 1, 2, {}); assert.equal(r.winner, null); assert.equal(r.draw, true); assert.equal(r.outcome, 'DRAW');
});
test('winner=aggregate not #category wins', () => {
  const a1 = [A(1,'strength',61),A(1,'speed',61),A(1,'abilities',61),A(1,'iq',61),A(1,'durability',10)];
  const a2 = [A(2,'strength',60),A(2,'speed',60),A(2,'abilities',60),A(2,'iq',60),A(2,'durability',99)];
  const r = calculateBuildMatchResult([...a1,...a2],1,2,{}); assert.equal(r.category_wins.p1,4); assert.equal(r.winner,2);
});
test('reverse=lowest wins', () => { const r = calculateBuildMatchResult([...full(1,80),...full(2,90)],1,2,{scoringMode:'reverse'}); assert.equal(r.winner,1); });
test('per-stat retains contributing character', () => {
  const mk=(pid,name)=>STATS.map(k=>A(pid,k,80,name==='Character A'?'cA':'cB',name));
  const r = calculateBuildMatchResult([...mk(1,'Character A'), ...mk(2,'Character B')],1,2,{});
  const s = r.per_stat.find(x=>x.stat==='strength'); assert.equal(s.p1_character_name,'Character A'); assert.equal(s.p2_character_name,'Character B');
});
test('resigned winner override', () => { const r=calculateBuildMatchResult([],1,2,{resignedWinner:2}); assert.equal(r.winner,2); assert.equal(r.outcome,'RESIGNED'); });

// ---------- keyboards ----------
test('compact callbacks <64; parse', () => { const s=cb('lock','bm-1','t-1','strength'); assert.ok(s.length<=64); assert.deepEqual(parseCb(s),{ns:'b',match_id:'bm-1',action:'lock',turn_id:'t-1',extra:'strength'}); });
test('matchKv hides filled; shows selected; pass/lock/resign', () => {
  const kv=matchKv('m','t',['iq','durability'],'iq',2); const texts=kv.inline_keyboard.flat().map(b=>b.text);
  assert.ok(texts.some(t=>t.includes('IQ'))); assert.ok(!texts.some(t=>/\bStrength\b/.test(t))); assert.ok(texts.some(t=>t.includes('Lock In'))); assert.ok(texts.some(t=>t.includes('Resign')));
});
test('challenge keyboards', () => { assert.ok(JSON.stringify(challengeKv('c','pvp')).includes('accept')); assert.ok(JSON.stringify(challengeKv('c','pvai')).includes('start_ai')); });

// ---------- scheduling ----------
test('skip completed; remaining only', () => {
  const parts=[1,2]; const a=full(1,80);
  assert.equal(getNextEligiblePlayer(parts,1,a),2); assert.equal(getNextEligiblePlayer(parts,1,[...a,...full(2,80)]),null); assert.equal(unfilledSlots(a,1).length,0); assert.ok(isComplete(a,1));
});

// ---------- AI ----------
test('AI only unfilled; balanced not perfect; deterministic; no future', () => {
  const char={stats:{strength:90,speed:80,abilities:70,iq:60,durability:50}}; let s=1; const rng=()=>((s=(s*1664525+1013904223)>>>0)/4294967296);
  const picks=Array.from({length:2000},()=>chooseAiStat(char,[...STATS],rng,{},'balanced'));
  assert.ok(picks.every(p=>STATS.includes(p))); const best=picks.filter(p=>p==='strength').length/2000; assert.ok(best>0.55&&best<0.85);
  assert.ok(Array.from({length:200},()=>chooseAiStat(char,[...STATS],rng,{},'hard')).filter(p=>p==='strength').length>150);
});
test('pass conservative; no pass if no passes; no pass if slot none', () => {
  const char={stats:{strength:10,speed:10,abilities:10,iq:10,durability:10}};
  assert.equal(shouldPass(char,['iq'],0,()=>0,{},'balanced'),false); assert.equal(shouldPass(char,[],1,()=>0,{},'balanced'),false);
});

// ---------- character validation + repository ----------
test('isIntStat', () => { assert.ok(isIntStat(0)&&isIntStat(100)); assert.ok(!isIntStat(101)&&!isIntStat(-1)&&!isIntStat(1.5)&&!isIntStat('5')&&!isIntStat(null)); });
test('normalizeRarity', () => { assert.equal(normalizeRarity('legendary'),'LEGENDARY'); assert.equal(normalizeRarity('MYTHICAL'),'MYTHICAL'); assert.equal(normalizeRarity('weird'),'COMMON'); });
const row = (o={}) => ({ slug:'x', display_name:'X', series:'S', rarity:'RARE', strength:80,speed:80,abilities:80,iq:80,durability:80, nsfw_source:0, frozen:1, image_url:'http://i', ...o });
test('normalizeCharacter valid; reject invalid; no fabricated', () => {
  assert.ok(normalizeCharacter(row())); assert.equal(normalizeCharacter(row()).stats.strength,80);
  assert.equal(normalizeCharacter(row({strength:null})),null); assert.equal(normalizeCharacter(row({strength:'x'})),null); assert.equal(normalizeCharacter(row({strength:200})),null);
  assert.equal(normalizeCharacter(row({nsfw_source:1})),null); assert.equal(normalizeCharacter(null),null);
});
test('numeric string stat normalized', () => { const c=normalizeCharacter(row({strength:'80'})); assert.equal(c.stats.strength,80); });
test('valid scored char from actual schema retrievable; raw-only not; missing image -> still playable (text fallback)', async () => {
  const db={ all: async () => [row(), row({slug:'raw', display_name:'Raw', strength:null}), row({slug:'imgless', display_name:'NoImg', image_url:null})] };
  const scan=await scanPool(db,{}); assert.ok(scan.valid.find(c=>c.name==='X')); assert.ok(!scan.valid.find(c=>c.name==='Raw')); assert.ok(scan.valid.find(c=>c.name==='NoImg')); // missing image not excluded
  const r=await getPlayableCharacter(db,{shown_character_ids:'[]'},{seed:1}); assert.ok(r.ok); assert.ok(r.character.stats); assert.ok(r.diagnostics);
});
test('empty pool -> structured reason, no silent, no fabricated', async () => {
  const r=await getPlayableCharacter({all:async()=>[]},{},{}); assert.equal(r.ok,false); assert.ok(r.reason); assert.ok(r.diagnostics);
});
test('no-repeat within match + repeat fallback', async () => {
  const db={all:async()=>[row({slug:'a',display_name:'A'}),row({slug:'b',display_name:'B'})]};
  const r1=await getPlayableCharacter(db,{shown_character_ids:JSON.stringify(['a','b'])},{repeatPolicy:'allow_repeat',seed:1}); assert.ok(r1.ok); // repeat allowed when exhausted
  const r2=await getPlayableCharacter(db,{shown_character_ids:JSON.stringify(['a','b'])},{repeatPolicy:'abort',seed:1}); assert.equal(r2.ok,false);
});
test('frozen semantics + provisional policy', async () => {
  const db={all:async()=>[row({frozen:0, display_name:'Unfrozen'})]};
  assert.equal((await scanPool(db,{requireFrozen:true})).valid.length,0); assert.equal((await scanPool(db,{requireFrozen:false})).valid.length,1);
});
