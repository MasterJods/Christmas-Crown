import test from 'node:test'
import assert from 'node:assert/strict'
import { Teams, TeamValidator } from '@pkmn/sim'
import { registry } from '../public/pokemon-pipeline/registry.js'
import { createEvent } from '../state.mjs'
import { encodeInput, moveExplorer, replayMovement, spawnExplorer, terrainHeight } from '../public/region.js'
import { findRoute } from '../public/world.js'
import { FORMAT } from '../teams.mjs'

const player = (station, group = 1) => ({ id: `${group}-${station}`, group, station })
const fixturePool = new Map(registry.entries.map(row=>[row.id,row]))
const trace = (mask,ticks,turn=0)=>encodeInput(mask,turn).repeat(ticks)

test('route costs include snowfall and movement replays identically', () => {
  assert.deepEqual(findRoute('village','lake'), { cost: 3, path: ['village','meadow','lake'] })
  assert.equal(findRoute('unknown','lake'), null)
  const walker=spawnExplorer('village')
  for(let i=0;i<60;i++) moveExplorer(walker,17,.004)
  assert.deepEqual(replayMovement(spawnExplorer('village'),trace(17,60,1)),walker)
  assert.equal(replayMovement(walker,'ffff'),null)
})

test('jumping lands and solid geometry keeps walkers out of the river', () => {
  let walker=spawnExplorer('village')
  moveExplorer(walker,32)
  assert.equal(walker.grounded,false)
  assert.ok(walker.y>0)
  walker=replayMovement(walker,trace(0,55))
  assert.equal(walker.grounded,true)
  walker=replayMovement(spawnExplorer('woods'),trace(8,36)+trace(17,180))
  assert.equal(walker.stance,'sprint')
  assert.ok(walker.x>2.5 && walker.z>=-22)
})

test('shared Candy packs, leveling and referee rewards are authoritative', () => {
  const snapshot=createEvent().snapshot()
  const names=['Lapras','Dragonite','Delibird']
  for(const group of snapshot.groups.slice(0,2)) group.collection=names.map((species,index)=>({
    id:`${group.id}-owned-${index}`,species,level:1,
  }))
  const game=createEvent({snapshot})
  let sequence=0
  const act=(station,action,data,id=1,key=`central-test-${++sequence}`)=>game.act(player(station,id),action,data,key)
  act('pokemart','buy',{cart:{candy10:1,rarecandy:2},prices:{candy10:450,rarecandy:50}},1,'candy-receipt-1')
  act('pokemart','buy',{cart:{candy10:1,rarecandy:2},prices:{candy10:450,rarecandy:50}},1,'candy-receipt-1')
  assert.equal(game.view(player('trainer')).group.inventory.rarecandy,17)
  assert.equal(game.view().market.find(row=>row.id==='rarecandy').stock,588)
  const leveled=act('trainer','level',{id:'1-owned-0',quantity:4})
  assert.equal(leveled.group.collection[0].level,5)
  assert.equal(leveled.group.inventory.rarecandy,13)
  for(const id of [1,2]){
    game.registerEventGroup(id,`12345${id}`,true)
    const team=act('trainer','lineup',{name:'Winter team',ids:names.map((_,index)=>`${id}-owned-${index}`)},id).group.lineups[0]
    assert.equal(TeamValidator.get(FORMAT).validateTeam(Teams.import(team.text)),null)
    assert.equal(Teams.import(team.text)[0].level,id===1?5:1)
    act('trainer','activate',{id:team.id},id)
  }
  act('admin','competition',{command:'tournament'})
  act('admin','schedule-tournament',{capacity:2})
  for (const id of [1,2]) act('arena','register',{username:`SnowScout${id}`},id)
  assert.throws(()=>act('trainer','level',{id:'1-owned-0',quantity:1}),/closed/)
  const match=act('admin','pair',{first:1,second:2}).matches[0]
  assert.throws(()=>act('admin','pair',{first:1,second:2}),/scheduled battle/)
  assert.throws(()=>act('arena','record-match',{id:match.id,winner:1,reference:'participant-result'}),/different station/)
  act('admin','record-match',{id:match.id,winner:1,reference:'referee-match-1',knockouts:{1:3,2:1}})
  assert.throws(()=>act('admin','record-match',{id:match.id,winner:1,reference:'referee-match-2'}),/scheduled/)
  assert.equal(game.view().standings[0].points,300)
  assert.equal(game.view(player('trainer',2)).group.coins,2250)
  act('arena','register',{username:'SnowScout1'},1)
  act('arena','register',{username:'SnowScout2'},2)
  assert.throws(()=>act('admin','pair',{first:1,second:2}),/pending round-robin/)
  assert.equal(game.view().standings[0].differential,2)
})

test('server-side roles and quote checks reject unauthorized or stale transactions', () => {
  const game = createEvent()
  const cart = { cart: { pokeball: 1 }, prices: { pokeball: 39 } }
  assert.throws(() => game.act(player('trainer'),'buy',cart,'test-000001'), /different station/)
  assert.throws(() => game.act(player('pokemart'),'buy',cart,'test-000002'), /Prices changed/)
  assert.throws(() => game.act(player('pokemart'),'buy',{ ...cart, cart: { pokeball: -1 } },'test-000003'), /exceed/)
  assert.equal(game.view(player('trainer')).group.coins, 2000)
  assert.equal(game.view().market.find(p => p.id === 'pokeball').stock, 150)
})

test('admin can end exploration immediately and advance into tournament later', () => {
  const game=createEvent()
  const ended=game.act(player('admin'),'competition',{command:'end-exploration'},'end-exploration-test-01')
  assert.equal(ended.competition.status,'paused')
  assert.equal(ended.competition.phase,'preparation')
  assert.throws(()=>game.act(player('exploration'),'world-start',{},'world-start-after-end-01'),/competition is paused/)
  const tournament=game.act(player('admin'),'competition',{command:'tournament'},'tournament-after-end-01')
  assert.equal(tournament.competition.status,'running')
  assert.equal(tournament.competition.phase,'tournament')
})

test('admin can reopen exploration from preparation', () => {
  const game=createEvent()
  game.act(player('admin'),'competition',{command:'preparation',minutes:30},'prep-before-reopen-01')
  const reopened=game.act(player('admin'),'competition',{command:'start',minutes:45},'reopen-from-preparation-01')
  assert.equal(reopened.competition.status,'running')
  assert.equal(reopened.competition.phase,'exploration')
})

test('admin can reopen after preparation rolls into tournament before matches are scheduled', () => {
  const game=createEvent({initialPhase:'tournament'})
  const reopened=game.act(player('admin'),'competition',{command:'start',minutes:45},'reopen-before-matches-01')
  assert.equal(reopened.competition.status,'running')
  assert.equal(reopened.competition.phase,'exploration')
})

test('admin can end scheduled matches and start exploration in one action after results', () => {
  const snapshot=createEvent().snapshot()
  snapshot.competition={status:'ended',phase:'results',endsAt:Date.now(),remaining:0}
  snapshot.matches=[{id:'pending-match',groups:[1,2],status:'awaiting-registration',round:1}]
  const game=createEvent({snapshot})
  const reopened=game.act(player('admin'),'competition',{command:'end-matches-start-exploration',minutes:35},'recover-event-start-01')
  assert.equal(reopened.matches[0].status,'cancelled')
  assert.equal(reopened.competition.status,'running')
  assert.equal(reopened.competition.phase,'exploration')
  assert.ok(reopened.competition.endsAt>Date.now())
})

test('admin can start exploration from ended results even with no matches to cancel', () => {
  const snapshot=createEvent().snapshot()
  snapshot.competition={status:'ended',phase:'results',endsAt:Date.now(),remaining:0}
  snapshot.matches=[]
  const game=createEvent({snapshot})
  const reopened=game.act(player('admin'),'competition',{command:'end-matches-start-exploration',minutes:35},'recover-no-matches-01')
  assert.equal(reopened.matches.length,0)
  assert.equal(reopened.competition.status,'running')
  assert.equal(reopened.competition.phase,'exploration')
})

test('five nearby gifts complete an accepted mission exactly once', () => {
  let now=0, serial=0
  const game=createEvent({now:()=>now})
  const act=(station,action,data)=>game.act(player(station),action,data,`mission-world-${++serial}`)
  act('missions','accept',{id:'lost-gifts'})
  let world=act('exploration','world-start',{})
  function send(input,Id) {
    now+=7000
    const {nonce,ticks}=world.explorer
    world=act('exploration','world-step',{nonce,sequence:ticks,trace:input,interaction:Id?{kind:'interact',id:Id}:undefined})
    return world.explorer.result
  }
  assert.equal(send('','wood-gift-1').kind,'error')
  assert.equal(send(trace(17,48)+trace(0,10)+trace(4,14)+trace(0,9),'wood-gift-1').kind,'pickup')
  assert.equal(send(trace(8,35)+trace(0,9)+trace(1,43)+trace(0,9),'wood-gift-2').kind,'pickup')
  send(trace(1,39)+trace(0,10))
  assert.equal(send(trace(4,73)+trace(0,10),'wood-gift-3').kind,'pickup')
  assert.equal(send(trace(8,8)+trace(0,8),'wood-gift-4').kind,'pickup')
  assert.equal(send('','wood-gift-5').kind,'pickup')
  assert.equal(world.group.missions['lost-gifts'],'complete')
  assert.equal(world.group.inventory.rarecandy,13)
  assert.equal(world.group.coins,3000)
  assert.equal(send('','wood-gift-3').kind,'error')
  assert.equal(world.group.coins,3000)
})


test('a restored event keeps authoritative progress and checkout idempotency', () => {
  const original=createEvent({now:()=>2000})
  const buyer=player('pokemart')
  const cart={cart:{pokeball:2},prices:{pokeball:100}}
  original.act(buyer,'buy',cart,'snapshot-purchase')
  const restored=createEvent({now:()=>3000,snapshot:original.snapshot()})
  const before=restored.view(buyer)
  assert.equal(before.group.inventory.pokeball,12)
  assert.equal(before.group.coins,1800)
  assert.equal(restored.act(buyer,'buy',cart,'snapshot-purchase').group.coins,1800)
  assert.equal(restored.view(buyer).market.find(item=>item.id==='pokeball').stock,148)
})

test('hidden discoveries and first claim stay authoritative across groups without sighting expiry',()=>{
 let time=0, serial=0
 const game=createEvent({now:()=>time,roll:()=>0,random:()=>0,assetPool:new Map([[25,fixturePool.get(25)]])})
 const accept=(group,action,data)=>game.act(player('exploration',group),action,data,`sighting-qa-${++serial}`)
 const sessions=[1,2].map(group=>accept(group,'world-start',{}))
 const report=game.view(player('pokesocial')).sightings.find(row=>row.regionId==='village')
 function step(i,trace,interaction){
   time+=3000
   const {nonce,ticks}=sessions[i].explorer
   sessions[i]=accept(i+1,'world-step',{nonce,sequence:ticks,trace,interaction})
   return sessions[i].explorer.result
 }
 const action={kind:'throw',id:report.id,ball:'pokeball'}
 assert.equal(step(0,'',action).kind,'error')
 assert.equal(sessions[0].group.inventory.pokeball,10)
 const approach=trace(8,12)+trace(0,8)+trace(1,17)+trace(0,8)
 assert.equal(step(0,approach).kind,'revealed')
 const revealed=sessions[0].encounters[0]
 const explorer=sessions[0].explorer.position
 assert.ok(Math.hypot(revealed.x-explorer.x,revealed.z-explorer.z)>=2.65)
 assert.equal(revealed.y,terrainHeight(revealed.x,revealed.z))
 assert.equal(sessions[1].encounters.length,0)
 assert.equal(step(1,approach),null)
 assert.equal(step(0,'',action).kind,'caught')
 assert.equal(step(1,'',action).kind,'error')
 assert.equal(sessions[1].group.inventory.pokeball,10)
 assert.equal(game.view(player('pokesocial',2)).sightings.find(row=>row.id===report.id).status,'claimed')
 assert.equal(sessions[1].population.village,23)
 time+=91000
 game.tickSightings()
 time+=910000
 game.tickSightings()
 const publicView=game.view({station:'pokesocial'})
 assert.equal(publicView.group,undefined)
 const ongoing=publicView.sightings.find(row=>row.status==='active')
 assert.ok(ongoing)
 assert.equal(ongoing.expiresAt,undefined)
 assert.equal(ongoing.classification,'Regular')
})


test('sightings remain empty when the asset pool is unavailable', () => {
  const game=createEvent({assetPool:new Map()})
  const view=game.view(player('exploration'))
  assert.deepEqual(view.explorationAssetForms,[])
  assert.equal(view.sightings,undefined)
  assert.deepEqual(game.view(player('pokesocial')).sightings,[])
})

test('legacy sprite sightings close as unavailable with inventory and points intact', () => {
  const previous=createEvent({now:()=>0,assetPool:fixturePool})
  const current=createEvent({now:()=>1000,snapshot:previous.snapshot(),assetPool:new Map()})
  const actor=player('exploration')
  const state=current.act(actor,'world-start',{},'legacy-start')
  const reports=current.view(player('pokesocial')).sightings
  assert.equal(reports.every(report=>report.status==='unavailable'),true)
  const result=current.act(actor,'world-step',{nonce:state.explorer.nonce,sequence:0,trace:'',
    interaction:{kind:'throw',id:reports[0].id,ball:'pokeball'}},'legacy-capture')
  assert.equal(result.explorer.result.kind,'error')
  assert.deepEqual(result.group.inventory,state.group.inventory)
  assert.equal(result.group.points,state.group.points)
})

test('three failed throws consume three balls and close the sighting globally', () => {
  let time=0, sequence=0
  const game=createEvent({now:()=>time,roll:()=>99,assetPool:new Map([[25,fixturePool.get(25)]])})
  const actor=player('exploration')
  let view=game.act(actor,'world-start',{},'failed-throws-start')
  const id=game.view(player('pokesocial')).sightings[0].id
  function step(trace,interaction){
    time+=5000
    const {nonce,ticks}=view.explorer
    view=game.act(actor,'world-step',{nonce,sequence:ticks,trace,interaction},`failed-throws-${++sequence}`)
    return view.explorer.result.kind
  }
  assert.equal(step(trace(8,12)+trace(0,8)+trace(1,17)+trace(0,8)),'revealed')
  const attempt={kind:'throw',id,ball:'pokeball'}
  assert.equal(step('',attempt),'missed')
  assert.equal(step('',attempt),'missed')
  assert.equal(step('',attempt),'escaped')
  assert.equal(view.group.inventory.pokeball,7)
  assert.equal(view.group.collection.length,0)
  assert.equal(game.view(player('pokesocial',2)).sightings[0].status,'escaped')
  assert.match(view.feed[0].text,/escaped/)
})

test('pseudo-legendary species appear once across forms and restarts', () => {
  const dragonite={id:149,speciesId:149,form:'dragonite',name:'Dragonite',habitat:'glacier',type:'Dragon / Flying'}
  const assetPool=new Map([
    [149,dragonite],
    [10149,{...dragonite,id:10149}],
    [248,{id:248,speciesId:248,form:'tyranitar',name:'Tyranitar',habitat:'cavern',type:'Rock / Dark'}],
    [131,{id:131,speciesId:131,form:'lapras',name:'Lapras',habitat:'lake',type:'Water / Ice'}],
  ])
  let time=0
  let event=createEvent({assetPool,now:()=>time,random:()=>0})
  assert.deepEqual(event.snapshot().publishedPseudoSpecies,[149])
  const saved=event.snapshot()
  saved.sightings=[]
  time+=310000
  event=createEvent({snapshot:saved,assetPool,now:()=>time,random:()=>0})
  assert.deepEqual(event.snapshot().publishedPseudoSpecies,[149,248])
  time+=310000
  event.tickSightings()
  assert.equal(event.snapshot().sightings[0].species,'Lapras')
})

test('the unique pseudo-legendary cap still allows regular sightings', () => {
  let time=0
  const snapshot=createEvent({now:()=>time}).snapshot()
  snapshot.publishedPseudoSpecies=Array.from({length:25},(_,i)=>3000+i)
  const assetPool=new Map([
    [149,{id:149,speciesId:149,form:'dragonite',name:'Dragonite',habitat:'glacier',type:'Dragon / Flying'}],
    [131,{id:131,speciesId:131,form:'lapras',name:'Lapras',habitat:'lake',type:'Water / Ice'}],
  ])
  time+=310000
  const event=createEvent({snapshot,assetPool,now:()=>time,random:()=>0})
  assert.equal(event.snapshot().publishedPseudoSpecies.length,25)
  assert.equal(event.snapshot().sightings[0].species,'Lapras')
})

test('an API-roster sighting can be caught and registered in a three-Pokémon Arena team', () => {
  const ninetales = fixturePool.get(38)
  assert.equal(ninetales.habitat, 'village')
  const assetPool = new Map([[38, { ...ninetales, name: 'Ninetales' }]])
  let time = 0, serial = 0
  const snapshot = createEvent({ now: () => time, assetPool: new Map() }).snapshot()
  snapshot.groups[0].collection = [
    { id: 'owned-lapras', species: 'Lapras', dex: 131, level: 1 },
    { id: 'owned-delibird', species: 'Delibird', dex: 225, level: 1 },
  ]
  const game = createEvent({ snapshot, assetPool, now: () => time, roll: () => 0, random: () => 0 })
  const act = (station, action, data) => game.act(player(station), action, data, 'api-roster-flow-' + ++serial)
  const report = game.view(player('pokesocial')).sightings.find(row => row.status === 'active')
  assert.equal(report.species, 'Ninetales')
  assert.equal(report.hidden, undefined)
  let world = act('exploration', 'world-start', {})
  assert.equal(world.encounters.length, 0)
  function step(input, interaction) {
    time += 3000
    const { nonce, ticks } = world.explorer
    world = act('exploration', 'world-step', { nonce, sequence: ticks, trace: input, interaction })
    return world.explorer.result.kind
  }
  const attempt = { kind: 'throw', id: report.id, ball: 'pokeball' }
  assert.equal(step('', attempt), 'error')
  assert.equal(step(trace(8,12) + trace(0,8) + trace(1,17) + trace(0,8)), 'revealed')
  assert.equal(step('', attempt), 'caught')
  assert.equal(game.view(player('pokesocial')).sightings.find(row => row.id === report.id).status, 'claimed')

  const collection = game.view(player('trainer')).group.collection
  assert.deepEqual(collection.map(p => p.species), ['Lapras', 'Delibird', 'Ninetales'])
  const lineup = act('trainer', 'lineup', { name: 'Winter scouts', ids: collection.map(p => p.id) }).group.lineups[0]
  act('trainer', 'activate', { id: lineup.id })
  act('admin','competition',{command:'tournament'})
  const registration = act('arena', 'register', { username: 'CrownScoutQA' }).group.registration
  assert.equal(registration.team.length, 3)
  assert.equal(TeamValidator.get(FORMAT).validateTeam(Teams.import(registration.text)), null)
})
