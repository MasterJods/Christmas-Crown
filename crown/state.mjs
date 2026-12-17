import { randomInt, randomUUID } from 'node:crypto'
import { championshipRanks, roundRobin } from './tournament.mjs'
import { hashGroupPin, verifyGroupPin } from './group-auth.mjs'
import { explorationAssets } from './pokemon-assets.mjs'
import { buildLineup, isPseudoLegendary, pokemonStats } from './teams.mjs'
import { crownPseudoSightingIds, isCrownPseudoSighting } from './sighting-roster.mjs'
import { analyzeCommunityText, publicScouting, recommendHabitats } from './analytics.mjs'
import { canTarget, distance, encounterAt, encounterSpawn, gifts, regionAt, regionById, regions, replayMovement, rescue, spawnExplorer, terrainHeight, supply, winterWeather } from './public/region.js'
import { places, placeById } from './public/world.js'

import { ARENA_TEAM_SIZE, captureOdds, rarityWeights } from './public/event-rules.js'

const products = [
  ['pokeball','Poké Ball',100,300], ['greatball','Great Ball',250,150],
  ['ultraball','Ultra Ball',500,75], ['rarecandy','Rare Candy',50,1200],
  ['candy10','Rare Candy Pack ×10',450,120], ['candy25','Rare Candy Pack ×25',1000,48],
]
const PSEUDO_SIGHTING_LIMIT = crownPseudoSightingIds.length
const candyPack={candy10:10,candy25:25}
const regionRarity={lake:'Rare',village:'Common',woods:'Uncommon',workshop:'Uncommon',
  glacier:'Very rare',sanctuary:'Rare',cavern:'Uncommon',meadow:'Common'}
const rarityFor=(zone,asset)=>isCrownPseudoSighting(asset.speciesId)?'Pseudo-legendary':
  Object.hasOwn(rarityWeights,asset.rarity)&&asset.rarity!=='Pseudo-legendary'?asset.rarity:regionRarity[zone.id]??'Uncommon'

const baseQuests = places.filter(place => place.id !== 'village').map(place => ({
  id: place.id, title: place.id === 'workshop' ? 'Find the Missing Delibird' : `Field Notes from ${place.name}`,
  location: place.id, kind: 'capture',
  description: `Find and capture ${place.species} in ${place.name}.`,
  coins: place.id==='workshop'?750:1500, candies:place.id==='workshop'?5:12, points:place.id==='workshop'?100:200,
}))
baseQuests.push(
  { id:'lost-gifts', location:'woods', kind:'gifts', title:'Recover the Lost Christmas Gifts',
    description:'Find and pick up five gifts scattered across Frostwood Forest.', coins:1000, candies:8, points:150 },
  { id:'lost-compass', location:'workshop', kind:'retrieve', title:'The Lost Workshop Compass',
    description:'Look behind the workshop for the expedition compass.',coins:750,candies:5,points:100 },
  { id:'winter-expedition', location:'woods', kind:'visit', title:'The Winter Expedition',
    description:'Travel to four distinct regions after accepting this mission.',coins:2000,candies:15,points:250 },
  { id:'lake-delivery', location:'lake', kind:'delivery', title:'Emergency Supply Delivery',
    description:'Deliver two Poké Balls from the shared bag to the Frozen Lake supply cache.', coins:750, candies:5, points:100 },
)
export const stationNames = ['trainer', 'exploration', 'pokemart', 'intelligence', 'pokesocial', 'missions', 'arena', 'admin', 'leaderboard']

const startingDefaults = { coins:2000, pokeball:10, greatball:3, ultraball:1, rarecandy:5 }
const preparationPhases = ['exploration', 'preparation']

export function createEvent({ initialPhase = 'exploration', roll = () => randomInt(100), now = Date.now, snapshot = null, random = Math.random, assetPool = explorationAssets } = {}) {
  let starting = { ...startingDefaults, ...snapshot?.starting }
  function makeGroup(name,id) { return {
    id, name, coins: starting.coins, points: 0, reputation: 0, battleWins:0, missionPoints:0, location: 'village', credits: 2,
    inventory: { pokeball:starting.pokeball, greatball:starting.greatball, ultraball:starting.ultraball, rarecandy:starting.rarecandy }, collection: [], missions: {},
    activity: [], discovered:['village'], collectedGifts: [], lineups: [], activeLineup: null, registration: null,
  }}
  const groups=['Evergreen Rangers','Aurora Guild','Candy Cane Crew'].map((name,index)=>makeGroup(name,index+1))
  const devices={}
  const groupCredentials = {}
  let competition={status:'running',phase:initialPhase,endsAt:null,remaining:null}
  const market = Object.fromEntries(products.map(([id, name, base, stock]) => [id, { id, name, base, price: base, stock:Math.ceil(stock*groups.length/6), capacity:Math.ceil(stock*groups.length/6), sold: 0, forecast: 0, period: 0, history: [] }]))
  const habitats=[...assetPool.values()].flatMap(asset=>{
    const zone=regions.find(entry=>entry.id===asset.habitat||entry.dex===asset.id)
    return zone?[{zone,asset,rarity:rarityFor(zone,asset)}]:[]
  })
  const quests=[...baseQuests]
  const typeMissions=new Map()
  for(const {zone,asset} of habitats){
    for(const type of (asset.type??zone.type).split('/').map(value=>value.trim())){
      if(typeMissions.has(type)) continue
      const quest={id:'field-type-'+type.toLowerCase(),location:zone.id,kind:'type',type,title:`${type}-type Field Study`,
        description:`Capture a ${type}-type Pokémon after accepting this mission.`,coins:850,candies:6,points:120}
      typeMissions.set(type,quest)
    }
  }
  quests.push(...typeMissions.values(),{id:'sighting-survey',location:'woods',kind:'investigate',
    title:'Verify a PokéSocial Sighting',description:'Travel to any active sighting and reveal its Pokémon.',
    coins:650,candies:4,points:80})
  const population=Object.fromEntries(places.map(place=>[place.id,habitats.filter(h=>h.zone.id===place.id).length*24]))
  const stock=Object.fromEntries(habitats.map(({asset})=>[asset.id,24]))
  const feed = []
  const audit = []
  let version = 0
  let announcement = 'The Christmas Region is open for expeditions.'
  const receipts = new Map()
  const explorers = new Map()
  const encounterSerial = Object.fromEntries(places.map(place => [place.id,0]))
  const sightings = []
  const spawnSettings={minSeconds:15,maxSeconds:90,...snapshot?.spawnSettings}
  const spawnMetrics={published:0,expired:0,attempts:0,caught:0,rarities:{},...snapshot?.spawnMetrics}
  const publishedPseudoSpecies=new Set()
  let nextSightingAt=now()
  const matches=[]
  const lastWeather=Object.fromEntries(regions.map(zone=>[zone.id,winterWeather(zone,now())]))
  if (snapshot) {
    const saved=structuredClone(snapshot)
    groups.splice(0,groups.length,...saved.groups.map(group=>({
      ...makeGroup(group.name,group.id),...group,inventory:{...group.inventory,rarecandy:group.inventory.rarecandy??0},
    })))
    Object.assign(devices,saved.devices)
    Object.assign(groupCredentials,saved.groupCredentials)
    competition={...competition,...saved.competition}
    for(const item of Object.values(market)){
      const prior=saved.market[item.id]
      if(prior?.base===item.base) Object.assign(item,prior)
    }
    matches.push(...(saved.matches??[]))
    Object.assign(lastWeather,saved.lastWeather)
    nextSightingAt=saved.nextSightingAt??now()
    Object.assign(stock,saved.stock)
    for(const {zone,asset} of habitats){
      if(!saved.stock&&saved.population[zone.id]!==undefined&&zone.dex===asset.id) stock[asset.id]=saved.population[zone.id]
    }
    for(const zone of places) population[zone.id]=habitats.filter(h=>h.zone.id===zone.id).reduce((sum,h)=>sum+stock[h.asset.id],0)
    Object.assign(encounterSerial,saved.encounterSerial)
    for(const [id,run] of saved.explorers) explorers.set(id,run)
    for(const key of saved.receiptKeys) receipts.set(key,true)
    feed.push(...saved.feed)
    audit.push(...saved.audit)
    sightings.push(...(saved.sightings??[]))
    const previouslyPublished=saved.publishedPseudoSpecies??sightings
      .filter(report=>report.rarity==='Pseudo-legendary')
      .map(report=>report.speciesId)
    for(const id of previouslyPublished) if(Number.isInteger(id)) publishedPseudoSpecies.add(id)
    for(const group of groups){
      if(!group.lineups.some(lineup=>lineup.id===group.activeLineup&&lineup.ids.length===ARENA_TEAM_SIZE))
        group.activeLineup=null
      if(group.registration?.team.length!==ARENA_TEAM_SIZE) group.registration=null
    }
    for(const match of matches){
      if(match.status==='scheduled'&&match.groups.some(id=>!groups.find(group=>group.id===id)?.registration))
        match.status='cancelled'
    }
    version=saved.version
    announcement=saved.announcement
  }
  function tickSightings() {
    const at=now()
    if(competition.status==='running'&&competition.endsAt&&competition.endsAt<=at){
      if (preparationPhases.includes(competition.phase)) competition={status:'running',phase:'tournament',endsAt:null,remaining:null}
      else competition={status:'ended',phase:'results',endsAt:at,remaining:0}
      version++
      return
    }
    if(competition.status!=='running' || !preparationPhases.includes(competition.phase)) return
    let changed=false
    for(const zone of regions){
      const weather=winterWeather(zone,at)
      if(weather===lastWeather[zone.id]) continue
      lastWeather[zone.id]=weather
      publishEvent(null,`${zone.name} weather changed to ${weather}.`)
      changed=true
    }
    for(const report of sightings) if(report.status==='active' && !assetPool.has(report.formId)) {
      report.status='unavailable'
      report.closedAt=at
      changed=true
    }
    for(const report of sightings){
      if(report.reservation?.expiresAt<=at){delete report.reservation; report.revealed={}; changed=true}
    }
    const candidates=habitats.filter(({zone,asset,rarity})=>stock[asset.id]>0 &&
      (rarity!=='Pseudo-legendary'||(publishedPseudoSpecies.size<PSEUDO_SIGHTING_LIMIT&&!publishedPseudoSpecies.has(asset.speciesId))) &&
      !sightings.some(report=>report.regionId===zone.id&&report.status==='active'))
    if(at>=nextSightingAt && candidates.length){
      const weights=candidates.map(({rarity})=>rarityWeights[rarity]/candidates.filter(other=>other.rarity===rarity).length)
      let choice=random()*weights.reduce((sum,value)=>sum+value,0)
      const {zone,asset,rarity}=candidates.find((_,index)=>(choice-=weights[index])<0)??candidates.at(-1)
      const point=encounterAt(zone,encounterSerial[zone.id]++)
      if (!point) return
      const coordinates={x:point.x,y:terrainHeight(point.x,point.z),z:point.z}
      const registered=groups.filter(group=>group.eventRegistered)
      const participating=registered.length ? registered : groups
      const active=participating.filter(group=>group.activity[0]?.at>=at-300000 || [...explorers.values()].some(run=>run.group===group.id&&(run.lastStep??run.started)>=at-120000)).length
      const remaining=competition.endsAt ? Math.max(60,(competition.endsAt-at)/1000) : 1800
      const gap=participating.reduce((sum,group)=>sum+Math.max(0,8-group.collection.length),0)
      const success=spawnMetrics.attempts ? Math.max(.25,spawnMetrics.caught/spawnMetrics.attempts) : .6
      const activeSightings=sightings.filter(report=>report.status==='active').length
      const desired=remaining/Math.max(1,gap)*(success+.25)
      const interval=Math.max(spawnSettings.minSeconds,Math.min(spawnSettings.maxSeconds,desired*(1+activeSightings*.12)/(1+active*.18)))
      nextSightingAt=at+Math.round(interval*1000)
      spawnMetrics.published++
      spawnMetrics.rarities[rarity]=(spawnMetrics.rarities[rarity]??0)+1
      sightings.unshift({
        id:'sighting-'+randomUUID(),regionId:zone.id,speciesId:asset.speciesId,formId:asset.id,
        species:asset.name??zone.species,type:asset.type??zone.type,...coordinates,hidden:coordinates,spawnRadius:2,discoveryRadius:2,createdAt:at,
        status:'active',remainingClaims:1,maxClaims:1,rarity,weather:winterWeather(zone,at),
        revealed:{},retryAt:{},attempts:0,
      })
      if(rarity==='Pseudo-legendary') publishedPseudoSpecies.add(asset.speciesId)
      publishEvent(null,`A ${asset.name??zone.species} sighting was reported in ${zone.name}.`)
      changed=true
    }
    if(sightings.length>100) {
      const old=sightings.findLastIndex(report=>report.status!=='active')
      if(old>=0) sightings.splice(old,1)
    }
    if(changed) version++
  }
  function questAvailable(quest){
    if(quest.kind==='capture') return (stock[placeById[quest.location].dex]??0)>0
    if(quest.kind==='type') return habitats.some(({zone,asset})=>stock[asset.id]>0&&
      (asset.type??zone.type).split('/').some(type=>type.trim()===quest.type))
    if(quest.kind==='investigate') return sightings.some(report=>report.status==='active')
    return true
  }
  function publicSightings() {
    return sightings.map(({id,regionId,formId,speciesId,species,type,x,y,z,spawnRadius,createdAt,status,remainingClaims,rarity,weather})=>({
      id,regionId,formId,speciesId,species:species??placeById[regionId].species,type,x,y,z,spawnRadius,createdAt,
      status,remainingClaims,rarity,weather,
      classification:isPseudoLegendary(species??placeById[regionId].species)?'Pseudo-legendary':'Regular',
    }))
  }
  function encounters(actorId) {
    const at=now()
    return sightings.flatMap(report=>{
      if(report.status!=='active'||!assetPool.has(report.formId)||report.reservation?.actorId!==actorId||report.reservation.expiresAt<=at||!report.remainingClaims||typeof report.revealed[actorId]!=='object'||
        (report.retryAt[explorers.get(actorId)?.group]??0)>at || !stock[report.formId]) return []
      const zone=placeById[report.regionId]
      return [{id:report.id,rarity:report.rarity,...report.revealed[actorId],zone:zone.id,dex:report.formId,speciesId:assetPool.get(report.formId).speciesId,form:assetPool.get(report.formId).form,species:report.species??zone.species,type:report.type}]
    })
  }
  function award(group, id) {
    if (group.missions[id] !== 'active') return
    const quest = quests.find(q => q.id===id)
    group.missions[id]='complete'
    group.coins+=quest.coins
    group.inventory.rarecandy+=quest.candies??0
    group.missionPoints+=quest.points
    group.points+=quest.points
    awardReputation(group,5)
    publishEvent(group,`Completed ${quest.title}.`)
    log(group,`Completed ${quest.title} (+${quest.coins} coins, +${quest.points} points).`,'achievement')
  }
  function capture(group, place, ball, target) {
    group.inventory[ball]--
    if (roll() >= captureOdds[target.rarity]?.[ball]) {
      log(group,`${target.species} broke free.`)
      return false
    }
    population[place.id]--
    stock[target.dex]--
    const discovered=!group.collection.some(p=>(p.speciesId??p.dex)===target.speciesId)
    group.collection.push({ id:randomUUID(), species:target.species, dex:target.dex, speciesId:target.speciesId, form:target.form, type:target.type, level:1, location:place.name, at:now() })
    if(discovered){group.points+=20;awardReputation(group,2)}
    publishEvent(group,`Caught ${target.species} at ${place.name}.`)
    log(group,`Caught ${target.species} at ${place.name}.`,'achievement')
    return true
  }

  function fail(message) { throw new Error(message) }
  function log(group, message, kind = 'activity') {
    const entry = { id: randomUUID(), at: now(), message, kind }
    group.activity.unshift(entry)
    audit.unshift({ ...entry, group: group.name })
    return entry
  }
  function publishEvent(group,text){
    feed.unshift({id:randomUUID(),groupId:group?.id??null,group:group?.name??'Christmas Crown',
      text,at:now(),caption:'',keywords:[],likes:[],comments:[],verified:true})
  }
  function awardReputation(group,amount){
    const tier=value=>value>=90?15:value>=75?10:value>=50?5:0
    const prior=tier(group.reputation)
    group.reputation=Math.min(100,group.reputation+amount)
    if(tier(group.reputation)>prior) log(group,`Unlocked a ${tier(group.reputation)}% PokéMart discount.`,'notification')
  }
  function marketStock(id){
    return candyPack[id]?Math.floor(market.rarecandy.stock/candyPack[id]):market[id].stock
  }
  function rank() {
    return championshipRanks(groups.map(({ id, name, points, reputation, collection, registration, battleWins, missionPoints, eventRegistered }) => ({
      id,name,points,reputation,battleWins,missionPoints,caught:collection.length,eventRegistered:Boolean(eventRegistered),
      registered:Boolean(registration),
    })),matches)
  }
  function view(actor = {}) {
    const group = groups.find(g => g.id === actor.group)
    return {
      ...(actor.station==='pokesocial' || group && ['trainer','intelligence'].includes(actor.station) ? {sightings:publicSightings()} : {}),
      version, announcement, competition, standings: rank(), quests:quests.filter(quest=>questAvailable(quest)||group?.missions[quest.id]).map(quest=>({...quest,available:questAvailable(quest)})), population: { ...population },
      ...(group && actor.station==='exploration' ? {
        explorer: explorers.get(actor.id),
        encounters: encounters(actor.id),
        waypointClosures: sightings.filter(report=>report.status!=='active' && !sightings.some(active=>active.status==='active'&&active.x===report.x&&active.z===report.z)).map(({x,y,z})=>[x,y,z]),
        explorationAssetForms:[...assetPool.keys()],
        weather: Object.fromEntries(regions.map(zone=>[zone.id,winterWeather(zone,now())])),
      } : {}),
      market: Object.values(market).map(item=>({...item,stock:marketStock(item.id)})), feed, role: actor.station,
      group:group&&{...group,collection:group.collection.map(p=>({...p,stats:pokemonStats(p)}))},
      ...(actor.station==='arena' && !group ? {matches:matches.map(match=>({
        id:match.id,round:match.round,groups:match.groups,status:match.status,winner:match.winner,
        ready:match.groups.filter(id=>{
          if (match.status==='scheduled') return Object.hasOwn(match.rosters??{},id)
          const registration=groups.find(group=>group.id===id)?.registration
          return registration && (!registration.matchId||registration.matchId===match.id)
        }),
      }))} : {}),
      ...(group&&['arena','trainer'].includes(actor.station)?{matches:matches.filter(m=>m.groups.includes(group.id)).map(({rosters,...match})=>match)}:{}),
      ...(group && actor.station === 'intelligence' ? {
        rivals: publicScouting(groups.filter(g => g.id !== group.id && g.eventRegistered), matches),
        recommendations: recommendHabitats(groups.filter(g => g.id !== group.id), group, population, publicSightings(), market),
      } : {}),
      ...(actor.station === 'admin' ? { audit: audit.slice(0, 100), devices, matches, eligibleModelCount:assetPool.size, starting, spawnSettings, spawnMetrics, credentialGroups:Object.keys(groupCredentials).map(Number), sightings:publicSightings(), registrations: groups.flatMap(g => g.registration ? [{ group: g.name, ...g.registration }] : []) } : {}),
    }
  }
  function changeMarket() {
    for (const item of Object.values(market).filter(row=>!candyPack[row.id])) {
      const oldPrice=item.price
      const lowStock=item.stock<=Math.ceil(item.capacity*.15)
      item.forecast = 0.35 * item.period + 0.65 * item.forecast
      const target = item.base * Math.min(1.8, Math.max(.7, .8 + item.forecast / item.capacity + .5 * (1 - item.stock / item.capacity)))
      item.price = Math.min(Math.floor(item.price * 1.15), Math.max(Math.ceil(item.price * .85), Math.round(target)))
      item.period = 0
      const nowAt=now()
      const periodDemand=item.forecast
      if (item.restockAt && nowAt>=item.restockAt && (item.restockBudget??2)>0) {
        const amount=Math.min(item.capacity-item.stock,Math.ceil(Math.max(item.capacity*.25,item.forecast*2)))
        item.stock+=amount
        item.restockBudget=(item.restockBudget??2)-1
        item.restockAt=null
        if(amount) publishEvent(null,`PokéMart restocked ${amount} units of ${item.name}.`)
      }
      if (lowStock && !item.restockAt && (item.restockBudget??2)>0 && (!competition.endsAt||competition.endsAt-nowAt>120000)) {
        item.restockAt=nowAt+120000
        publishEvent(null,`Low stock at PokéMart for ${item.name}. A restock is due in two minutes.`)
      }
      if(Math.abs(item.price-oldPrice)>=oldPrice*.1) publishEvent(null,`PokéMart changed ${item.name} from ${oldPrice} to ${item.price} coins.`)
      item.history.push({ at:nowAt, price:item.price, priorPrice:oldPrice, stock:item.stock, forecast:periodDemand, reason:lowStock?'low stock':'demand and available stock' })
      item.history = item.history.slice(-20)
    }
    for(const id of Object.keys(candyPack)){
      const pack=market[id], candy=market.rarecandy
      const target=Math.round(pack.base*candy.price/candy.base)
      pack.price=Math.min(Math.floor(pack.price*1.15),Math.max(Math.ceil(pack.price*.85),target))
      pack.forecast=candy.forecast/candyPack[id]
      pack.history.push({at:now(),price:pack.price,stock:marketStock(id)})
      pack.history=pack.history.slice(-20)
    }
  }
  function registerEventGroup(id, pin, host = false) {
    const existing = groups.find(group => group.id === id)
    if (groupCredentials[id] && !host) {
      if (!verifyGroupPin(pin, groupCredentials[id])) fail('Invalid group identifier or PIN.')
      return
    }
    const hasSavedProgress=existing&&(existing.eventRegistered||existing.points||existing.collection.length||existing.activity.length||Object.keys(existing.missions).length)
    if (!host && hasSavedProgress) fail('Ask the organizer to assign a PIN to this existing group.')
    if (!existing?.eventRegistered && !['registration','exploration'].includes(competition.phase)) fail('Group registration is closed.')
    const credential = hashGroupPin(pin)
    if (Object.entries(groupCredentials).some(([groupId,hash])=>Number(groupId)!==id&&verifyGroupPin(pin,hash))) fail('Choose a PIN that another group has not used.')
    if (existing) {
      existing.name = 'Group#' + id
      existing.eventRegistered = true
    } else {
      groups.push({ ...makeGroup('Group#' + id, id), eventRegistered: true })
      for (const [product, , , initialStock] of products) {
        const item = market[product]
        const capacity = Math.ceil(initialStock * groups.length / 6)
        item.stock += capacity - item.capacity
        item.capacity = capacity
      }
    }
    groupCredentials[id] = credential
    audit.unshift({at:now(),group:host?'Admin':'Trainer',message:'Configured credentials for Group#'+id+'.'})
    version++
  }

  function act(actor, action, data = {}, key) {
    const valid = {
      buy: 'pokemart',
      accept: 'missions', recommend: 'intelligence', publish: 'pokesocial', like: 'pokesocial', comment: 'pokesocial',
      register: 'arena', withdraw: 'arena', lineup: 'trainer', activate: 'trainer', deleteLineup: 'trainer',
      'world-start': 'exploration', 'world-step': 'exploration',
      level: 'trainer', 'configure-group':'admin', 'starting-resources':'admin', 'spawn-settings':'admin', 'reset-pre-event':'admin', 'station-device':'admin', 'competition':'admin', 'schedule-tournament':'admin', pair: 'admin', 'record-match': 'admin', announce: 'admin', market: 'admin',
    }
    if (!Object.hasOwn(valid, action) || valid[action] !== actor.station) fail('This action belongs to a different station.')
    const group = groups.find(g => g.id === actor.group)
    if (!group && actor.station !== 'admin') fail('Sign in with a group account.')
    if (typeof key !== 'string' || !/^[\w-]{10,80}$/.test(key)) fail('Missing request ID.')
    const receiptKey = `${action}:${actor.id}:${key}`
    if (receipts.has(receiptKey) || receipts.has(`${actor.id}:${key}`)) return view(actor)
    if (competition.status==='running' && competition.endsAt && competition.endsAt<=now()) tickSightings()
    const status=competition.status
    const phase=competition.phase
    const prepActions=['buy','accept','level','world-step']
    if (actor.station!=='admin' && phase==='registration' && !['world-start','recommend'].includes(action)) fail('The organizer has not opened exploration.')
    if (prepActions.includes(action) && !preparationPhases.includes(phase)) fail('Preparation has closed for this phase.')
    if (['pair','record-match','schedule-tournament','register','withdraw'].includes(action) && phase!=='tournament') fail('The official tournament is closed.')
    if(actor.station!=='admin'&&status!=='running'&&!(phase==='registration'&&action==='world-start')) fail('The competition is '+status+'.')
    let changed = true
    switch (action) {
      case 'world-start': {
        const existing=explorers.get(actor.id)
        const location=existing?.group===group.id ? existing.location : group.location
        const position=existing?.group===group.id ? existing.position : spawnExplorer(location)
        explorers.set(actor.id,{ group:group.id, nonce:randomUUID(), position, location, ticks:0, started:now(), result:null })
        break
      }
      case 'world-step': {
        const run=explorers.get(actor.id)
        if (!run || run.nonce!==data.nonce || data.sequence!==run.ticks) fail('Exploration checkpoint is out of sync.')
        const ticks=typeof data.trace==='string' ? data.trace.length/4 : Infinity
        if (run.ticks+ticks>(now()-run.started)/1000*30+12) fail('Movement checkpoint arrived too early.')
        let location=run.location
        const visited=[]
        const position=replayMovement(run.position,data.trace,point=>{
          const zone=regionAt(point)
          if(zone&&zone.id!==location){location=zone.id;visited.push(zone)}
          return true
        })
        if(!position) fail('Invalid movement checkpoint.')
        run.ticks+=ticks
        run.lastStep=now()
        run.result=null
        if(visited.length) group.location=location
        run.location=location
        changed=ticks>0||Boolean(data.interaction)
        run.position=position
        for(const zone of visited){
          if(!group.discovered.includes(zone.id)) group.discovered.push(zone.id)
          if(group.missions['winter-expedition']==='active'){
            group.expeditionVisits??=[]
            if(!group.expeditionVisits.includes(zone.id)) group.expeditionVisits.push(zone.id)
            if(group.expeditionVisits.length>=4) award(group,'winter-expedition')
          }
        }

        const revealed=[]
        for(const report of sightings) {
          if(report.status==='active' && assetPool.has(report.formId) && report.remainingClaims>0 &&
            (!report.reservation||report.reservation.expiresAt<=now()) &&
            (!isPseudoLegendary(report.species)||group.collection.filter(p=>isPseudoLegendary(p.species)).length<2) &&
            report.regionId===location && typeof report.revealed[actor.id]!=='object' && position.grounded &&
            distance(position,report.hidden)<=report.discoveryRadius) {
            const spawn=encounterSpawn(position,report.hidden,report.speciesId)
            if(!spawn)continue
            report.reservation={actorId:actor.id,groupId:group.id,expiresAt:now()+45000}
            report.revealed={[actor.id]:spawn}
            revealed.push(report.id)
          }
        }
        if(revealed.length) {
          changed=true
          award(group,'sighting-survey')
          run.result={kind:'revealed',text:'A wild Pokémon has appeared!',target:revealed[0]}
        }
        if(data.interaction?.kind==='throw') {
          const target=encounters(actor.id).find(item=>item.id===data.interaction.id)
          const ball=data.interaction.ball
          const odds=target && captureOdds[target.rarity]?.[ball]
          const pseudoLimit=target && isPseudoLegendary(target.species)&&group.collection.filter(p=>isPseudoLegendary(p.species)).length>=2
          if(revealed.includes(data.interaction.id) || !target || target.zone!==location || !canTarget(position,target) || !odds || !group.inventory[ball] || pseudoLimit) {
            run.result={kind:'error',text:'No valid target in range, or that ball is unavailable.'}
          } else {
            const place=placeById[target.zone]
            spawnMetrics.attempts++
            const caught=capture(group,place,ball,target)
            const report=sightings.find(item=>item.id===target.id)
            if(caught) {
              spawnMetrics.caught++
              report.remainingClaims--
              if(!report.remainingClaims) {report.status='claimed';report.closedAt=now()}
            } else {
              report.attempts=(report.attempts??0)+1
              if(report.attempts>=3){
                report.status='escaped'
                report.closedAt=now()
                publishEvent(group,`${target.species} escaped at ${place.name}.`)
              } else report.reservation.expiresAt=now()+45000
            }
            if(caught){
              if(target.dex===place.dex) award(group,place.id)
              for(const type of target.type.split('/').map(value=>value.trim())){
                const quest=typeMissions.get(type)
                if(quest) award(group,quest.id)
              }
            }
            run.result={kind:caught?'caught':report.status==='escaped'?'escaped':'missed',
              text:caught?`Caught ${target.species}!`:report.status==='escaped'?`${target.species} escaped!`:`${target.species} broke free. ${3-report.attempts} tries left.`,target:target.id}
          }
        }
        if(data.interaction?.kind==='interact') {
          const id=data.interaction.id
          const gift=gifts.find(item=>item.id===id)
          if(gift && distance(position,gift)<=2.3 && group.missions['lost-gifts']==='active' && !group.collectedGifts.includes(id)) {
            group.collectedGifts.push(id)
            if(group.collectedGifts.length===gifts.length) award(group,'lost-gifts')
            run.result={kind:'pickup',text:`Christmas gifts recovered: ${group.collectedGifts.length}/${gifts.length}`}
          } else if(id===rescue.id && distance(position,rescue)<=2.3 && group.missions['lost-compass']==='active'){
            award(group,'lost-compass')
            run.result={kind:'pickup',text:'Workshop compass recovered!'}
          } else if(id===supply.id && distance(position,supply)<=2.3 && group.missions['lake-delivery']==='active' && group.inventory.pokeball>=2) {
            group.inventory.pokeball-=2
            award(group,'lake-delivery')
            run.result={kind:'delivery',text:'Supplies delivered!'}
          } else run.result={kind:'error',text:'This objective is unavailable, already complete, or missing supplies.'}
        }
        break
      }
      case 'buy': {
        const entries = Object.entries(data.cart ?? {})
        if (!entries.length || entries.length > products.length) fail('Choose products first.')
        const discount = group.reputation >= 90 ? .15 : group.reputation >= 75 ? .1 : group.reputation >= 50 ? .05 : 0
        let cost = 0, candies = 0
        for (const [id, quantity] of entries) {
          if (!Object.hasOwn(market, id) || !Number.isInteger(quantity) || quantity < 1 || quantity > marketStock(id)) fail('One or more quantities exceed available stock.')
          if (market[id].price !== data.prices?.[id]) fail('Prices changed. Review your cart before checking out.')
          if(id==='rarecandy'||candyPack[id]) candies+=quantity*(candyPack[id]??1)
          cost += Math.ceil(market[id].price * (1 - discount)) * quantity
        }
        if(candies>market.rarecandy.stock) fail('The basket exceeds shared Rare Candy stock.')
        if (group.coins < cost) fail('Insufficient PokéCoins.')
        group.coins -= cost
        for (const [id, quantity] of entries) {
          const units=quantity*(candyPack[id]??1)
          const product=candyPack[id]?'rarecandy':id
          const item=market[product]
          item.stock-=units
          item.sold+=units
          item.period+=units
          group.inventory[product]=(group.inventory[product]??0)+units
        }
        log(group, `PokéMart receipt • ${entries.map(([id, quantity]) => `${quantity} × ${market[id].name}`).join(', ')} • ${cost} coins`)
        break
      }
      case 'accept': {
        const quest = quests.find(q => q.id === data.id)
        if (!quest || group.missions[data.id] || !questAvailable(quest)) fail('This mission is unavailable.')
        if (Object.values(group.missions).filter(status => status === 'active').length >= 3) fail('You can have up to three active missions.')
        group.missions[quest.id] = 'active'
        log(group, `Accepted ${quest.title}.`)
        break
      }
      case 'recommend': {
        if (group.credits < 1 || !placeById[data.id]) fail('A research credit and valid destination are required.')
        group.credits--
        const place = placeById[data.id]
        log(group, `Intel recommends scouting ${place.species} at ${place.name}.`, 'recommendation')
        group.activity[0].location=place.id
        break
      }
      case 'publish': {
        const caption=String(data.caption??'').trim()
        if(caption.length<5||caption.length>180) fail('Write a community update of 5–180 characters.')
        if(feed.some(post=>post.groupId===group.id&&!post.verified&&
          (post.caption.toLowerCase()===caption.toLowerCase() || now()-post.at<30000))) fail('Wait before posting another distinct update.')
        const keywords=[...new Set(caption.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[])].slice(0,6)
        feed.unshift({id:randomUUID(),groupId:group.id,group:group.name,text:'Community update',
          at:now(),caption,keywords,textAnalytics:analyzeCommunityText(caption),likes:[],comments:[],verified:false})
        break
      }
      case 'like': {
        const post = feed.find(p => p.id === data.id)
        if (!post || post.groupId === group.id || post.likes.includes(group.id)) fail('This interaction is unavailable.')
        post.likes.push(group.id)
        const owner = groups.find(g => g.id === post.groupId)
        if(owner && !feed.some(other=>other!==post&&other.groupId===owner.id&&other.likes.includes(group.id)))
          awardReputation(owner,3)
        break
      }
      case 'comment': {
        const post=feed.find(entry=>entry.id===data.id)
        const text=typeof data.text==='string'?data.text.trim():''
        if(!post || post.groupId===group.id || !text || text.length>160) fail('Write a comment of 1 to 160 characters.')
        post.comments??=[]
        if(post.comments.length>=60) fail('This discussion is full.')
        if(post.comments.some(c=>c.groupId===group.id&&(c.text.toLowerCase()===text.toLowerCase()||now()-c.at<15000))) fail('Wait before commenting again.')
        post.comments.push({id:randomUUID(),groupId:group.id,group:group.name,text,textAnalytics:analyzeCommunityText(text),at:now()})
        break
      }
      case 'lineup': {
        const name = String(data.name ?? '').trim().slice(0, 45)
        const ids = data.ids
        if (!name || !Array.isArray(ids) || !ids.length || ids.length > ARENA_TEAM_SIZE || new Set(ids).size !== ids.length || !ids.every(id => group.collection.some(p => p.id === id))) fail('Pick one to three distinct owned Pokémon and enter a team name.')
        const roster = ids.map(id => group.collection.find(p => p.id === id))
        const draft = buildLineup(name, roster, typeof data.text === 'string' ? data.text : '', data.edits && typeof data.edits==='object' ? data.edits : {})
        const lineup = group.lineups.find(team => team.id === data.id)
        if (lineup) {
          if(group.registration?.lineupId===lineup.id) fail('This lineup is locked for the Arena.')
          Object.assign(lineup, draft)
          if (group.activeLineup === lineup.id && lineup.ids.length !== ARENA_TEAM_SIZE) group.activeLineup = null
        }
        else {
          if (group.lineups.length >= 20) fail('Delete a lineup before creating another.')
          group.lineups.push({ id: randomUUID(), ...draft })
        }
        break
      }
      case 'activate':
        if (!group.lineups.some(t => t.id === data.id && t.ids.length === ARENA_TEAM_SIZE)) fail('The arena format requires exactly three Pokémon.')
        group.activeLineup = data.id
        break
      case 'deleteLineup':
        if(group.registration?.lineupId===data.id) fail('This lineup is locked for the Arena.')
        group.lineups = group.lineups.filter(t => t.id !== data.id)
        if (group.activeLineup === data.id) group.activeLineup = null
        break
      case 'level': {
        const pokemon=group.collection.find(p=>p.id===data.id)
        if(!pokemon||!Number.isSafeInteger(data.quantity)||data.quantity<1) fail('Choose an owned Pokémon and a valid Candy quantity.')
        if(group.registration?.team.some(p=>p.id===pokemon.id)) fail('This Pokémon is locked in the Arena roster.')
        const used=Math.min(data.quantity,50-pokemon.level)
        if(used<1||group.inventory.rarecandy<used) fail('Maximum level reached or insufficient Rare Candies.')
        const level=pokemon.level+used
        const updates=group.lineups.filter(team=>team.ids.includes(pokemon.id)).map(lineup=>{
          const roster=lineup.ids.map(id=>id===pokemon.id?{...pokemon,level}:group.collection.find(p=>p.id===id))
          const text=lineup.text.replace(/^Level: .+$/gm,'')
          return {lineup,draft:buildLineup(lineup.name,roster,text)}
        })
        pokemon.level=level
        group.inventory.rarecandy-=used
        for(const {lineup,draft} of updates) Object.assign(lineup,draft)
        log(group,`Used ${used} Rare Candies on ${pokemon.species} (Lv. ${pokemon.level}).`)
        break
      }
      case 'configure-group': {
        if (!Number.isSafeInteger(data.group) || data.group < 1) fail('Enter a valid group number.')
        registerEventGroup(data.group,data.pin,true)
        break
      }
      case 'spawn-settings': {
        const min=Number(data.minSeconds), max=Number(data.maxSeconds)
        if (!Number.isInteger(min)||!Number.isInteger(max)||min<5||max>600||min>max) fail('Use a spawn interval from 5 to 600 seconds.')
        Object.assign(spawnSettings,{minSeconds:min,maxSeconds:max})
        audit.unshift({at:now(),group:'Admin',message:'Updated sighting spawn interval limits.'})
        break
      }
      case 'starting-resources': {
        if (phase!=='registration') fail('Starting resources can only change during registration.')
        const values = Object.fromEntries(Object.keys(startingDefaults).map(key=>[key, Number(data[key])]))
        if (Object.values(values).some(value=>!Number.isSafeInteger(value)||value<0||value>100000)) fail('Enter valid starting quantities.')
        starting = values
        for (const group of groups.filter(group=>!group.eventRegistered)) {
          group.coins=starting.coins
          group.inventory={pokeball:starting.pokeball,greatball:starting.greatball,ultraball:starting.ultraball,rarecandy:starting.rarecandy}
        }
        audit.unshift({at:now(),group:'Admin',message:'Updated starting resources for new registrations.'})
        break
      }
      case 'reset-pre-event': {
        if (phase!=='registration' || data.confirmation!=='RESET PRE-EVENT') fail('Reset requires registration phase and explicit confirmation.')
        const group = groups.find(group=>group.id===Number(data.group))
        if (!group || matches.length || feed.some(post=>post.groupId===group.id) || group.points || group.collection.length || Object.keys(group.missions).length) fail('Only an unused pre-event group can be reset.')
        Object.assign(group, makeGroup(group.name,group.id))
        group.eventRegistered=false
        delete groupCredentials[group.id]
        audit.unshift({at:now(),group:'Admin',message:'Reset pre-event Group#'+group.id+'.'})
        break
      }
      case 'station-device': {
        if(!/^[a-z0-9-]{1,24}$/i.test(data.id??'')||!['exploration','missions','pokesocial','pokemart','intelligence','arena'].includes(data.station))
          fail('Enter a terminal identifier and physical station.')
        devices[data.id]=data.station
        audit.unshift({at:now(),group:'Admin',message:`Assigned ${data.id} to ${data.station}.`})
        break
      }
      case 'competition': {
        const at=now()
        if(data.command==='end-matches-start-exploration'){
          const minutes=Number(data.minutes)
          if(phase!=='results'||status!=='ended') fail('This recovery action is only available after the event has ended.')
          if(!Number.isInteger(minutes)||minutes<1||minutes>1440) fail('Set a duration between 1 and 1440 minutes.')
          if(matches.some(match=>match.status==='complete')) fail('Completed matches cannot be cleared by this action.')
          const pending=matches.filter(match=>match.status==='scheduled'||match.status==='awaiting-registration').length
          if(!pending) fail('There are no scheduled matches to end.')
          matches.splice(0,matches.length)
          for(const group of groups) group.registration=null
          competition={status:'running',phase:'exploration',endsAt:at+minutes*60000,remaining:null}
          audit.unshift({at,group:'Admin',message:`Ended ${pending} scheduled match(es) and reopened exploration.`})
        } else if(data.command==='start'){
          const minutes=Number(data.minutes)
          if(!Number.isInteger(minutes)||minutes<1||minutes>1440) fail('Set a duration between 1 and 1440 minutes.')
          const beforeMatches=phase==='tournament'&&matches.length===0
          if (!['registration','exploration','preparation'].includes(phase) && !beforeMatches || status==='ended') fail('Exploration cannot reopen after tournament matches are scheduled.')
          competition={status:'running',phase:'exploration',endsAt:at+minutes*60000,remaining:null}
        } else if (data.command==='preparation' && phase==='exploration') {
          const minutes=Number(data.minutes)
          if (!Number.isInteger(minutes)||minutes<1||minutes>1440) fail('Set a duration between 1 and 1440 minutes.')
          competition={status:'running',phase:'preparation',endsAt:at+minutes*60000,remaining:null}
        } else if (data.command==='tournament' && preparationPhases.includes(phase)) {
          competition={status:'running',phase:'tournament',endsAt:null,remaining:null}
        } else if(data.command==='pause'&&competition.status==='running'){
          competition={status:'paused',phase,endsAt:null,remaining:competition.endsAt?Math.max(0,competition.endsAt-at):null,pausedAt:at}
        } else if(data.command==='end-exploration'&&competition.status==='running'&&phase==='exploration'){
          competition={status:'paused',phase:'preparation',endsAt:null,remaining:0,pausedAt:at}
        } else if(data.command==='resume'&&competition.status==='paused'){
          const elapsed=at-competition.pausedAt
          for(const report of sightings.filter(item=>item.status==='active')){
            if(report.reservation) report.reservation.expiresAt+=elapsed
          }
          nextSightingAt+=elapsed
          competition={status:'running',phase,endsAt:competition.remaining===null?null:at+competition.remaining,remaining:null}
        } else if(data.command==='end' && phase==='tournament' && !matches.some(match=>match.status!=='complete'&&match.status!=='cancelled')) competition={status:'ended',phase:'results',endsAt:at,remaining:0}
        else fail('This event transition is unavailable.')
        audit.unshift({at,group:'Admin',message:`Competition action: ${data.command}.`})
        break
      }
      case 'schedule-tournament': {
        if (matches.length) fail('The official schedule already exists.')
        const ids=groups.filter(group=>group.eventRegistered).map(group=>group.id)
        const capacity=Number(data.capacity)
        if (ids.length<2 || !Number.isInteger(capacity) || capacity<1 || capacity>64) fail('Register at least two groups and set a valid battle capacity.')
        competition.battleCapacity=capacity
        matches.push(...roundRobin(ids).map(pair=>({...pair,id:randomUUID(),status:'awaiting-registration',at:now()})))
        audit.unshift({at:now(),group:'Referee',message:'Generated the official round-robin schedule.'})
        break
      }
      case 'pair': {
        if (matches.filter(match=>match.status==='scheduled').length >= (competition.battleCapacity??64)) fail('The simultaneous battle capacity is full.')
        const entrants=[data.first,data.second].map(id=>groups.find(g=>g.id===id))
        if (entrants.some(g=>g?.registration?.team.length!==ARENA_TEAM_SIZE)||entrants[0]===entrants[1]) fail('Select two groups with legal three-Pokémon registrations.')
        if (matches.some(match=>match.status==='scheduled'&&match.groups.some(id=>entrants.some(g=>g.id===id)))) fail('One of these groups already has a scheduled battle.')
        const match=matches.find(match=>match.groups.every(id=>entrants.some(group=>group.id===id)))
        if (!match || match.status!=='awaiting-registration') fail('Choose a pending round-robin battle.')
        if(entrants.some(group=>group.registration.matchId&&group.registration.matchId!==match.id)) fail('Both groups must register for this matchup.')
        match.status='scheduled'
        match.rosters=structuredClone(Object.fromEntries(entrants.map(group=>[group.id,group.registration])))
        match.scheduledAt=now()
        audit.unshift({at:now(),group:'Referee',message:`Scheduled official match ${match.id}`})
        break
      }
      case 'record-match': {
        const match=matches.find(m=>m.id===data.id)
        const reference=typeof data.reference==='string'?data.reference.trim():''
        if(!match||match.status!=='scheduled'||!match.groups.includes(data.winner)||!reference||reference.length>300||
          matches.some(m=>m.reference===reference)) fail('A scheduled match, valid winner and unique match reference are required.')
        const knockouts=Object.fromEntries(match.groups.map(id=>[id,data.knockouts?.[id]]))
        if (Object.values(knockouts).some(count=>!Number.isInteger(count)||count<0||count>ARENA_TEAM_SIZE)) fail('Record the verified knockout count for both groups.')
        Object.assign(match,{status:'complete',winner:data.winner,loser:match.groups.find(id=>id!==data.winner),reference,knockouts,verifiedAt:now()})
        for(const id of match.groups){
          const entrant=groups.find(g=>g.id===id), won=id===data.winner
          entrant.coins+=won?1000:250
          entrant.points+=won?300:50
          entrant.battleWins+=Number(won)
          entrant.registration=null
          awardReputation(entrant,won?5:2)
          log(entrant,`Referee verified an official battle ${won?'win':'loss'}.`,'achievement')
        }
        audit.unshift({at:now(),group:'Referee',message:`Verified match ${match.id} (${reference}).`})
        publishEvent(groups.find(g=>g.id===data.winner),'Won an official Winter Arena battle.')
        break
      }
      case 'register': {
        if (data.matchId && !matches.some(match=>match.id===data.matchId && match.status==='awaiting-registration' && match.groups.includes(group.id))) {
          fail('This group cannot register for the selected matchup.')
        }
        const username = String(data.username ?? '').trim()
        if (!/^[A-Za-z0-9][A-Za-z0-9 -]{0,17}$/.test(username)) fail('Enter a valid Pokémon Showdown username.')
        const team = group.lineups.find(t => t.id === group.activeLineup)
        if (team?.ids.length !== ARENA_TEAM_SIZE) fail('Activate a three-Pokémon lineup in the Trainer App.')
        if (group.registration) fail('Your group is already registered.')
        const normalized = username.toLowerCase().replace(/[^a-z0-9]/g, '')
        if (groups.some(g => g.registration?.normalized === normalized)) fail('This Showdown username is already registered.')
        const roster=team.ids.map(id=>group.collection.find(p=>p.id===id))
        const validated=buildLineup(team.name,roster,team.text)
        group.registration = { lineupId:team.id, matchId:data.matchId??null, username, normalized, team: team.ids.map(id => ({ ...group.collection.find(p => p.id === id) })), text: validated.text, items: { ...validated.items }, at: now() }
        log(group, `Registered for Winter Arena as ${username}.`)
        break
      }
      case 'withdraw':
        if(data.matchId && (!matches.some(match=>match.id===data.matchId&&match.status==='awaiting-registration'&&match.groups.includes(group.id)) || !group.registration || group.registration.matchId && group.registration.matchId!==data.matchId)) fail('This group has no registration for that matchup.')
        if(matches.some(m=>m.status==='scheduled'&&m.groups.includes(group.id))) fail('This group has a scheduled official match.')
        group.registration = null; log(group, 'Withdrew from Winter Arena.'); break
      case 'announce':
        announcement = String(data.message ?? '').trim().slice(0, 220)
        if (!announcement) { announcement = 'The Christmas Region is open for expeditions.' }
        break
      case 'market':
        changeMarket()
        audit.unshift({at:now(),group:'Admin',message:'Requested a manual market analysis.'})
        break
    }
    receipts.set(receiptKey, true)
    if (action==='world-step'&&receipts.size>30000) {
      const checkpoint=[...receipts.keys()].find(id=>id.startsWith('world-step:'))
      if (checkpoint) receipts.delete(checkpoint)
    }
    if (changed) version++
    return view(actor)
  }
  tickSightings()
  return {
    view, act, tickSightings, registerEventGroup,
    arenaExport(groupId,matchId) {
      const match=matches.find(row=>row.id===matchId&&row.groups.includes(groupId))
      if(!match) fail('Select your official matchup.')
      const registration=match.rosters?.[groupId]??(match.status==='awaiting-registration' ? groups.find(group=>group.id===groupId)?.registration : undefined)
      if(!registration || (registration.matchId && registration.matchId!==matchId)) fail('Register your team for this matchup first.')
      return registration.text
    },
    scout(id) { return publicScouting(groups.filter(group=>group.id===id&&group.eventRegistered),matches)[0] },
    isEventGroup(id) { return groups.some(group => group.id === id && group.eventRegistered) },
    verifyEventGroup(id,pin) { return verifyGroupPin(pin, groupCredentials[id]) },
    terminalAllowed(id,station){return !Object.keys(devices).length||devices[id]===station},
    tickMarket() { if(competition.status==='running'&&preparationPhases.includes(competition.phase)){changeMarket();version++} },
    snapshot() {
      return structuredClone({groups,market,population,stock,encounterSerial,feed,audit,lastWeather,version,announcement,sightings,publishedPseudoSpecies:[...publishedPseudoSpecies],nextSightingAt,matches,competition,devices,starting,groupCredentials,spawnSettings,spawnMetrics,
        explorers:[...explorers],receiptKeys:[...receipts.keys()]})
    },
  }
}
