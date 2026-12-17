import { ARENA_TEAM_SIZE } from './event-rules.js'
import { places, placeById, routes, findRoute } from './world.js'
import { distance, regions, regionAt, regionById, trailSegments } from './region.js'

const stations = {
  trainer: ['Trainer App', 'Group headquarters', '❄'],
  exploration: ['Exploration', 'Christmas Region', '✧'],
  pokemart: ['PokéMart', 'Winter market', '✦'],
  intelligence: ['Intelligence', 'Strategy observatory', '◈'],
  pokesocial: ['PokéSocial', 'Community feed', '♡'],
  missions: ['Missions', 'Christmas quest board', '♧'],
  arena: ['Winter Arena', 'Showdown registration', '⚑'],
  leaderboard: ['Leaderboard', 'Championship standings', '♛'],
  admin: ['Event Admin', 'Organizer console', '⚙'],
}
const station = document.body.dataset.station
const app = document.querySelector('#app')
const notice = document.querySelector('#notice')
const sessionKey = `crown-group-session:${station}`
const sharedCounter = ['pokemart', 'missions'].includes(station)
const publicStation = ['pokesocial','arena'].includes(station)
let token = publicStation ? null : sessionStorage.getItem(sessionKey)
let state
let course
let running = false
let busy = false
let cart = {}
let confirmation
let manualWaypoint
let lastSessionActivity=0
let tab = 'Overview'
let editing
let formationEdits={}
let formationOrder=[]
let habitat='village'
let config = {}
let messageTimer
let scoutProfile
let researchQuestion = 'counter'

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const time = timestamp => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(timestamp)
const button = (label, action, id = '', extra = '') => `<button type="button" data-action="${action}" data-id="${esc(id)}" ${extra}>${label}</button>`
const panel = (title, content, cls = '') => `<section class="panel ${cls}"><h2>${title}</h2>${content}</section>`
const empty = message => `<p class="muted">${message}</p>`
const sprite = (p, artwork = false) => {
  const id=Number(p.dex)
  const root='https://raw.githubusercontent.com/PokeAPI/sprites/d7b009d97244ac1454f6ef44ed808ad5b9f8edab/sprites/pokemon/'
  const path=artwork?'other/official-artwork/':''
  return `<img class="sprite" alt="" loading="lazy" src="${root}${path}${id}.png">`
}
const group = () => state.group
const discount = () => group().reputation >= 90 ? .15 : group().reputation >= 75 ? .1 : group().reputation >= 50 ? .05 : 0
document.body.dataset.station = station


async function api(path, payload) {
  const response = await fetch(`/api/${publicStation&&path==='state'?'state?station='+station:path}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

function flash(message, error = false) {
  clearTimeout(messageTimer)
  notice.textContent = message
  notice.dataset.error = String(error)
  notice.dataset.discovery = String(message==='A wild Pokémon has appeared!')
  messageTimer = setTimeout(() => { notice.textContent = '' }, notice.dataset.discovery==='true'?2700:5500)
}

const trainerSections = [['Overview','⌂'],['Collection','◉'],['Team Builder','♜'],['Inventory','▣'],['Account','♟'],
  ['Missions','✦'],['Recommendations','◈'],['Wallet','◆'],['Activity','☷'],['Achievements','♢'],['Notifications','♢'],['Members','♟'],['Battle records','⚑']]
let courseError = false
function trainerLobby() {
  const g = group()
  const team = g.lineups.find(t => t.id === g.activeLineup)
  const roster = team ? team.ids.map(id => g.collection.find(p => p.id === id)).filter(Boolean) : g.collection.slice(0,3)
  return `<section class="trainer-lobby"><div class="snow" aria-hidden="true"></div>
    <div class="lobby-player"><b class="lobby-emblem" aria-hidden="true">❄</b><div><small>Trainer headquarters · Group ${String(g.id).padStart(2,'0')}</small><h1>${esc(g.name)}</h1><small>Championship rank #${state.standings.findIndex(row=>row.id===g.id)+1}</small></div></div>
    <div class="lobby-meters"><span>◈ ${g.coins} coins</span><span>✦ ${g.points} points</span></div>
    <p class="lobby-announcement">${esc(state.announcement)}</p>
    <div class="lobby-roster" aria-label="Party">${roster.map(p=>`<button type="button" data-action="tab" data-id="Collection" title="${esc(p.species)}">${sprite(p)}</button>`).join('')}</div>
    <nav class="lobby-dock" aria-label="Trainer quick navigation">${trainerSections.slice(0,5).map(([label,icon])=>button(`<span aria-hidden="true">${icon}</span>${label}`,'tab',label,`aria-pressed="${tab===label}"`)).join('')}</nav></section>`
}

function hero() {
  const [name, region, icon] = stations[station]
  if (station === 'trainer' && group()) return trainerLobby()
  return `<section class="hero">
    <div class="snow" aria-hidden="true"></div><div class="hero-copy">
      <p class="eyebrow">${icon} &nbsp; ${region}</p>
      <h1>${station === 'trainer' ? 'The Christmas<br>Crown' : name}</h1>
      <p>${esc(state.announcement)}</p>
      <p class="muted">${esc(state.competition.phase)}${state.competition.endsAt ? ' · Cutoff ' + time(state.competition.endsAt) : ''}</p>
      ${group() ? `<div class="quickstats"><span>${esc(group().name)}</span><span>◈ ${group().coins} coins</span></div>` : ''}
    </div>
  </section>`
}

function groupInput(value = '') {
  return `<label>Group identifier<input name="group" required placeholder="Group#1" value="${esc(value)}" autocomplete="off" maxlength="24"></label>`
}

function groupPinInput() {
  return '<label>Group PIN<input name="pin" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{6,12}" maxlength="12" required></label>'
}
document.addEventListener('pointerdown', touchSession)
document.addEventListener('keydown', touchSession)
function touchSession() {
  if (!token || Date.now()-lastSessionActivity<60000) return
  lastSessionActivity=Date.now()
  void api('session-activity',{}).catch(()=>{})
}

function scoutPanel() {
  const content=scoutProfile ? `<h3>${esc(scoutProfile.name)}</h3><p>${scoutProfile.wins} wins · ${scoutProfile.losses} losses · Average Lv. ${scoutProfile.averageLevel.toFixed(1)} · Highest Lv. ${scoutProfile.highestLevel}</p>
    ${scoutProfile.roster.map(p=>`<details><summary>${esc(p.name)} · Lv. ${p.level} · ${p.types.map(esc).join(' / ')}</summary>
      <p>${Object.entries(p.stats).map(([stat,value])=>`${esc(stat.toUpperCase())} ${value} (base ${p.baseStats[stat]})`).join(' · ')}</p>
      <p>Weak to ${Object.entries(p.matchups).filter(([,multiplier])=>multiplier>1).map(([type,multiplier])=>`${esc(type)} ×${multiplier}`).join(', ')||'none'}</p>
      <p>Resists ${Object.entries(p.matchups).filter(([,multiplier])=>multiplier>0&&multiplier<1).map(([type])=>esc(type)).join(', ')||'none'} · Immune to ${Object.entries(p.matchups).filter(([,multiplier])=>multiplier===0).map(([type])=>esc(type)).join(', ')||'none'}</p></details>`).join('')||'<p>No Pokémon caught yet.</p>'}`:''
  return panel('Public opponent scouting',`<form id="scout" class="stack">${groupInput(scoutProfile?.name??'')}<button>Search group</button></form>${content}`)
}

function signIn() {
  if (station === 'admin') return panel('Host sign-in', `<form id="login" class="stack">
    <label>Host access code<input required name="pin" type="password" autocomplete="current-password"></label>
    <button>Sign in</button></form>`, 'narrow')
  return panel(station === 'intelligence' ? 'Find a group' : 'Group registration', `<form id="group-session" class="stack">
    ${groupInput()}${groupPinInput()}
    <div class="buttons"><button>${station === 'intelligence' ? 'Open group scouting' : 'Continue with group'}</button>
    ${station==='trainer'?'<button name="create" value="true">Register new group</button>':''}</div>
  </form>`, 'narrow') + (station==='intelligence' ? scoutPanel() : '')
}

function groupConfirmation(label) {
  return `<form id="group-confirmation" class="stack">${groupInput()}${groupPinInput()}
    <div class="buttons"><button>${label}</button>${button('Cancel','cancel-confirmation')}</div>
  </form>`
}

function activity(entries) {
  return entries.length ? `<ul class="activity">${entries.map(entry => `<li><span>${esc(entry.message)}</span><time>${time(entry.at)}</time></li>`).join('')}</ul>` : empty('No activity yet.')
}

function collections() {
  const owned = group().collection
  return panel('Pokémon collection', `<label>Search Pokémon<input id="filter-pokemon" placeholder="Name or type"></label>
    <div class="grid cards">${owned.map(p => `<article class="card collection" data-search="${esc(`${p.species} ${p.type}`.toLowerCase())}">${sprite(p)}<h3>${esc(p.species)}</h3><p>${esc(p.type)} · Lv. ${p.level}</p><small>${esc(p.location)} · ${time(p.at)}</small>
      <p>${Object.entries(p.stats??{}).map(([stat,value])=>`${stat.toUpperCase()} ${value}`).join(' · ')}</p>
      <form id="level" class="stack"><input name="id" type="hidden" value="${p.id}">
      <label>Rare Candies<input name="quantity" type="number" min="1" max="49" value="1" required></label>
      <button ${p.level>=50||!group().inventory.rarecandy||group().registration?.team.some(member=>member.id===p.id)?'disabled':''}>Raise level</button></form></article>`).join('')}</div>
    ${owned.length ? '' : empty('Your catches from Exploration will appear here.')}`)
}

function teamSlots(ids) {
  return Array.from({length:ARENA_TEAM_SIZE},(_,i)=>{
    const p=group().collection.find(item=>item.id===ids[i])
    return `<div class="team-slot" data-slot="${i}">${p?`${sprite(p)}<span>${esc(p.species)}</span>`:`<span>Open slot ${i+1}</span>`}</div>`
  }).join('')
}
function setupEditors(ids) {
  return ids.map(id=>{
    const p=group().collection.find(item=>item.id===id)
    const edit=formationEdits[id]??{}
    return p?`<div class="set-editor"><strong>${esc(p.species)}</strong>
      <label>Moves<input name="moves-${id}" placeholder="Default set or up to four comma-separated moves" value="${esc(edit.moves)}"></label>
</div>`:''
  }).join('')
}
function updateTeamSlots(form) {
  const checked=[...form.querySelectorAll('input[name="ids"]:checked')]
  if(checked.length>ARENA_TEAM_SIZE) {checked.at(-1).checked=false;flash('A saved lineup can have up to three Pokémon.',true);return}
  const selected=new Set(checked.map(field=>field.value))
  formationOrder=formationOrder.filter(id=>selected.has(id))
  for(const id of selected) if(!formationOrder.includes(id)) formationOrder.push(id)
  const ids=formationOrder
  form.querySelector('.team-slots').innerHTML=teamSlots(ids)
  form.querySelector('.set-editors').innerHTML=setupEditors(ids)
}
function lineup() {
  const g = group()
  const selected = g.lineups.find(team => team.id === editing)
  return panel('Team builder', `<form id="lineup" class="stack">
    <label>Lineup name<input name="name" value="${esc(selected?.name)}" maxlength="45" required></label>
    <div class="team-workbench">
      <fieldset><legend>Owned Pokémon</legend><div class="choices owned-picker">
      ${g.collection.map(p => `<label draggable="true" data-owned="${p.id}">${sprite(p)}<input type="checkbox" name="ids" value="${p.id}" ${selected?.ids.includes(p.id) ? 'checked' : ''}><span>${esc(p.species)} <small>${esc(p.type)}</small></span></label>`).join('') || empty('Catch Pokémon to build a lineup.')}
      </div></fieldset>
      <fieldset><legend>Team slots</legend><div class="team-slots" aria-label="Selected lineup">${teamSlots(selected?.ids??[])}</div><small>Choose or drag Pokémon here. Exactly three are needed for Arena. A saved lineup may contain up to three.</small></fieldset>
    </div>
    <div class="set-editors">${setupEditors(selected?.ids??[])}</div>
    <details><summary>Advanced Showdown set editor</summary>
      <label>Showdown sets<textarea name="text" maxlength="5000" rows="7" placeholder="Leave blank for validated default sets">${esc(selected?.text)}</textarea></label>
    </details><div class="buttons"><button ${g.collection.length ? '' : 'disabled'}>Save lineup</button>${editing ? button('Cancel edit', 'edit-lineup', '') : ''}</div></form>
    <div class="grid cards">${g.lineups.map(team => {
      const roster = team.ids.map(id => g.collection.find(p => p.id === id))
      const distribution = Object.entries(roster.flatMap(p => p.type.split(' / ')).reduce((result, type) => ({ ...result, [type]: (result[type] ?? 0) + 1 }), {}))
      return `<article class="card"><h3>${esc(team.name)} ${g.activeLineup === team.id ? '<span class="tag">Active</span>' : ''}</h3><p>${roster.map(p => esc(p.species)).join(' · ')}</p><small>${distribution.map(([type, count]) => `${esc(type)} × ${count}`).join(' · ')}</small>
      <div class="buttons">${button('Edit', 'edit-lineup', team.id)}${button('Duplicate', 'duplicate', team.id)}${button('Delete', 'deleteLineup', team.id)}${button('Activate', 'activate', team.id, team.ids.length !== ARENA_TEAM_SIZE ? 'disabled title="Exactly three Pokémon required"' : '')}</div>
      <details><summary>Team coverage</summary>
      <p>Average base Speed · ${team.analytics.averageBaseSpeed}</p>
      <p>Super-effective move coverage · ${team.analytics.coverage.join(', ') || 'None'}</p>
      <ul class="coverage">${Object.entries(team.analytics.vulnerabilities).map(([type,count]) =>
        `<li><span>${esc(type)}</span><meter min="0" max="${roster.length}" value="${count}">${count}</meter><span>${count}/${roster.length} weak</span></li>`).join('')}</ul>
      </details>
      <div class="arena-roster">${roster.map(p=>`<span>${sprite(p)}<small>${esc(p.species)}</small></span>`).join('')}</div><div class="buttons">${button('Showdown TXT', 'txt', team.id)}${button('Copy team', 'copy', team.id)}${button('CSV', 'csv', team.id)}</div></article>`
    }).join('')}</div>`)
}

function trainer() {
  const g = group()
  const labels = trainerSections.slice(5).map(([label]) => label)
  const tabs = `<div class="tabs" aria-label="Trainer sections">${labels.map(label => button(esc(label), 'tab', label, `aria-pressed="${tab === label}"`)).join('')}</div>`
  let content
  switch (tab) {
    case 'Collection': content = collections(); break
    case 'Team Builder': content = lineup(); break
    case 'Inventory': content = panel('Group inventory', `<div class="metrics">${Object.entries(g.inventory).map(([id, quantity]) => `<div><strong>${quantity}</strong><span>${esc(state.market.find(p => p.id === id)?.name ?? id)}</span></div>`).join('')}</div>`); break
    case 'Wallet': content = panel('Wallet', `<p>${g.coins} PokéCoins · ${Math.round(discount() * 100)}% PokéMart discount</p>${activity(g.activity.filter(e => /coins|receipt/i.test(e.message)))}`); break
    case 'Missions': content = missions(true); break
    case 'Recommendations': content = panel('Private intelligence reports', activity(g.activity.filter(e => e.kind === 'recommendation'))); break
    case 'Activity': content = panel('Group activity', activity(g.activity)); break
    case 'Analytics': content = panel('Group statistics', `<p>${g.collection.length} captures · ${Object.values(g.missions).filter(s => s === 'complete').length} completed missions · ${g.reputation} reputation</p>`); break
    case 'Notifications': content = panel('Notifications', activity(g.activity.slice(0, 8))+sightingCards(true)); break
    case 'Achievements': content = panel('Achievements',activity(g.activity.filter(entry=>entry.kind==='achievement'))); break
    case 'Battle records': content = panel('Battle records',(state.matches??[]).length?`<ul class="activity">${state.matches.map(match=>`<li>${esc(match.id)} · ${match.status==='complete'?(match.winner===g.id?'Win':'Loss'):'Scheduled'}</li>`).join('')}</ul>`:g.registration?`<p>Showdown registration: ${esc(g.registration.username)}</p>`:'<p>No battle records available.</p>'); break
    case 'Account': content=panel('Account settings',`<p>${esc(g.name)} · Group ${g.id}</p>${button(station === 'admin' ? 'Sign out' : 'Change group','logout')}`);break
    case 'Members': content = panel('Group members', `<p>${esc(g.name)} · Group 0${g.id}</p><p>Use Group#${g.id} at the event stations.</p>`); break
    default: content = `<div class="metrics"><div><strong>#${state.standings.findIndex(s => s.id === g.id) + 1}</strong><span>Event rank</span></div><div><strong>${g.points}</strong><span>Christmas points</span></div><div><strong>${g.reputation}</strong><span>Reputation</span></div><div><strong>${g.collection.length}</strong><span>Pokémon owned</span></div><div><strong>${g.credits}</strong><span>Research credits</span></div></div>
      <div class="grid two">${panel('Group activity', activity(g.activity.slice(0, 6)))}${panel('Your next move', `<p>${esc(g.activity.find(e => e.kind === 'recommendation')?.message ?? 'Check the mission board before your next expedition.')}</p><p>Active lineup: ${esc(g.lineups.find(t => t.id === g.activeLineup)?.name ?? 'Choose a lineup')}</p><p>${Object.values(g.missions).filter(s => s === 'active').length} active missions</p>${button('View mission progress','tab','Missions')}`)}</div>`
  }
  return tabs + content
}

function exploration() {
  return `<section class="region-game" aria-label="Christmas Region exploration">
    <canvas id="course" width="960" height="540" aria-label="Third-person Christmas Region"></canvas>
    <div class="region-hud">
      <div class="region-locator"><button class="region-mini" type="button" data-action="world-map" aria-label="Open world map">
        <svg viewBox="39 44 22 22" aria-hidden="true"><g data-world-markers></g><circle data-world-you r="0"/><path data-world-facing d="M0 -1.7 .9 .8 0 .4 -.9 .8Z" fill="#fff1b2" stroke="#162c40" stroke-width=".24"/></svg><span class="mini-north" aria-hidden="true">N</span>
      </button><div class="region-location"><h1 id="region-name">Christmas Region</h1><span id="region-weather">Loading world…</span></div></div>
      <div class="region-account" id="region-account"></div>
      <div class="region-objectives" id="region-objectives"></div>
      <div class="region-aim" id="region-aim" hidden><span class="region-reticle" aria-hidden="true"></span><span id="region-target"></span></div>
      <div class="region-objective-tracking" id="region-nearby"></div>
      <div class="region-bottom"><strong id="region-prompt"></strong>
        <div class="region-belt" aria-label="Poké Ball belt">${Object.entries(ballLabels).map(([id,label])=>`<button type="button" class="ball-slot" data-action="world-ball" data-id="${id}" aria-label="${label}"><i class="hud-ball ${id}" aria-hidden="true"></i><span data-ball-count="${id}"></span></button>`).join('')}</div>
      </div>
      <div class="region-shortcuts">${button('Map · M','world-map')}${button('Bag · Tab','world-inventory')}${button('Aim · F','world-aim')}${button('Throw · R','world-throw')}${button('Interact · E','world-interact')}${button('Settings','world-pause')}</div>
      <div class="region-touch">${['left','forward','back','right','sprint','jump'].map(key=>`<button type="button" data-hold="${key}">${key}</button>`).join('')}</div>
      <div id="region-overlay" class="region-overlay" hidden></div>
      ${courseError ? `<div class="region-error">${button('Retry 3D world','retry-scene')}</div>` : ''}
    </div>
  </section>`
}

const worldKeys=new WeakMap()
let lastWorldFrame, worldOverlay, trackedLocation
let worldQuality='medium', worldSensitivity=1
const worldAudio={ambient:.75,effects:.8,music:0}
let mapZoom=1,mapPan={x:0,y:0},mapGesture
let socialTab='sightings'
const ballLabels={pokeball:'Poké Ball',greatball:'Great Ball',ultraball:'Ultra Ball'}
const makeRequestKey=()=>crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
function worldAction(action,data) {
  if(!worldKeys.has(data)) worldKeys.set(data,makeRequestKey())
  return api('action',{action,data,key:worldKeys.get(data)})
}
function trackedPoint() {
  return manualWaypoint ?? regionById[trackedLocation]
}
function waypointClosed(point) {
  return state.waypointClosures?.some(([x,y,z])=>Math.hypot(x-point.x,y-point.y,z-point.z)<.02)
}
function atlasPosition(x,z) {
  const rows=[[-86,0],[-72,7],[-51,17],[-32,27],[-25,33],[-13,41],[0,55],[12,66.667]]
  const value=Math.max(-86,Math.min(12,z))
  const index=Math.min(rows.length-2,rows.findIndex((row,i)=>i<rows.length-1&&rows[i+1][0]>=value))
  const [a,b]=rows.slice(index,index+2)
  return {x:50+x*1.83,y:a[1]+(value-a[0])/(b[0]-a[0])*(b[1]-a[1])}
}
function mapMarkers(full=false) {
  const target=trackedPoint()
  const route=target && findRoute(state.explorer?.location??group().location,target.regionId??target.id)
  const points=route?.path.map(id=>regionById[id])??[]
  if(target?.regionId) points.push(target)
  const path=points.map(p=>{const at=atlasPosition(p.x,p.z);return {x:at.x,z:at.y}})
  const active=new Set(state.quests.filter(q=>group().missions[q.id]==='active').map(q=>q.location))
  const discovered=new Set(['village',group().location,...(group().discovered??[])])
  const routeArt=path.length>1?`<path class="charted-trail" d="${path.map((p,i)=>i?`Q${path[i-1].x} ${p.z} ${p.x} ${p.z}`:`M${p.x} ${p.z}`).join(' ')}"/>`:''
  const terrain='<image href="/illustrated-region.webp" x="0" y="0" width="100" height="66.667" preserveAspectRatio="none"/>'
  const landmarks=regions.map(zone=>full?`<g class="atlas-pin" tabindex="0" role="button" aria-label="Track ${esc(zone.name)}" data-action="world-track" data-id="${zone.id}" transform="translate(${atlasPosition(zone.x,zone.z).x} ${atlasPosition(zone.x,zone.z).y})"><title>${esc(zone.name)} · </title><circle r="2.3" fill="${active.has(zone.id)?'#ffd578':discovered.has(zone.id)?'#26765f':'#758696'}"/><text y="4.5">${esc(zone.name)}</text></g>`:`<circle cx="${atlasPosition(zone.x,zone.z).x}" cy="${atlasPosition(zone.x,zone.z).y}" r=".7" fill="${active.has(zone.id)?'#ffae52':zone.color}"/>`).join('')
  const mappedTrails=full ? trailSegments.map(([x,z,x2,z2])=>{
    const start=atlasPosition(x,z), end=atlasPosition(x2,z2)
    return `<path class="atlas-trail" d="M${start.x} ${start.y} L${end.x} ${end.y}"/>`
  }).join('') : ''
  const waypoint=manualWaypoint ? atlasPosition(manualWaypoint.x,manualWaypoint.z) : null
  return terrain+mappedTrails+routeArt+landmarks+(waypoint ? `<circle cx="${waypoint.x}" cy="${waypoint.y}" r="1.4" fill="#c83f54" aria-label="Entered waypoint"/>` : '')

}
function applyMapPosition() {
 const svg=app.querySelector('.world-atlas svg')
 if(svg) svg.style.transform=`translate(${mapPan.x}px,${mapPan.y}px) scale(${mapZoom})`
}
function sightingCards(compact=false) {
  const list=(state.sightings??[]).filter(report=>!compact||report.status==='active')
  return list.length ? `<div class="sighting-grid">${list.map(report=>`<article class="card sighting-card">
    <header><span class="tag">${esc(report.type)}</span><strong>${esc(report.status.toUpperCase())}</strong></header>
    ${sprite({dex:report.formId},true)}<h3>${esc(report.species)} · ${esc(regionById[report.regionId].name)}</h3>
    <p><span class="tag">${esc(report.classification)}</span> <span class="tag">${esc(report.rarity==='Pseudo-legendary'?'Crown tier':report.rarity)}</span></p>
    <p>X ${report.x.toFixed(2)} · Y ${report.y.toFixed(2)} · Z ${report.z.toFixed(2)}</p>
    <p><small>Reported ${time(report.createdAt)} · ${esc(report.weather)}</small></p>
    ${report.status==='active'?`<p>Search within ${report.spawnRadius} world units of the report.</p>`:report.status==='unavailable'?'<p>The required 3D model is unavailable.</p>':'<p>This sighting has closed.</p>'}
  </article>`).join('')}</div>` : empty('No sightings yet.')
}
function receiveWorld(next) {
  if(next.version<state.version || !next.group) return
  const recommendation=next.group.activity.find(e=>e.kind==='recommendation' && !state.group.activity.some(old=>old.id===e.id))
  const mission=next.quests.find(q=>next.group.missions[q.id]==='active' && !state.group.missions[q.id])
  const receipt=next.group.activity.find(e=>e.message.startsWith('PokéMart receipt') && !state.group.activity.some(old=>old.id===e.id))
  const inventoryChanged=Object.keys(ballLabels).some(id=>next.group.inventory[id]!==state.group.inventory[id])
  const mapChanged=next.version!==state.version && worldOverlay==='map'
  const oldTarget=trackedPoint()
  state=next
  if(oldTarget && manualWaypoint && waypointClosed(manualWaypoint)) {
    manualWaypoint=undefined
    course?.track(null)
    flash('The tracked sighting has closed.')
  }
  updateWorldAccount()
  if((inventoryChanged && worldOverlay==='inventory') || mapChanged) showWorldOverlay(worldOverlay)
  if(recommendation) flash(recommendation.message)
  else if(mission) flash(`New mission: ${mission.title}`)
  else if(receipt) flash('PokéMart updated your shared inventory.')
}
function updateWorldAccount() {
  const element=document.getElementById('region-account')
  if(!element) return
  const {status,phase}=state.competition
  const label=phase==='registration' ? 'Waiting for host to start Exploration' : phase
  element.textContent=`Group ${String(group().id).padStart(2,'0')} · ${group().coins} coins · ${label}${status==='running'?'':` · Competition ${status}`}`
  const intel=group().activity.find(entry=>entry.kind==='recommendation')
  const active=state.quests.filter(q=>group().missions[q.id]==='active')
  document.getElementById('region-objectives').innerHTML=active.map(q=>`<p>✦ ${esc(q.title)}${q.kind==='gifts'?` · ${group().collectedGifts.length}/5`:q.kind==='visit'?` · ${group().expeditionVisits?.length??0}/4`:''}</p>`).join('')+
    (intel?.location?`<p>${button('Track '+esc(regionById[intel.location].name),'world-track',intel.location)}</p>`:'')
  app.querySelector('[data-world-markers]').innerHTML=mapMarkers()
}
function worldFrame(frame) {
  lastWorldFrame=frame
  const {player,zone,weather,aiming,pokemon,nearby,detected,selected,ball,odds,effect}=frame
  document.getElementById('region-name').textContent=zone.name
  document.getElementById('region-weather').textContent=weather
  const dot=app.querySelector('[data-world-you]'), arrow=app.querySelector('[data-world-facing]')
  dot.setAttribute('cx',player.x);dot.setAttribute('cy',player.z)
  const mapAt=atlasPosition(player.x,player.z)
  dot.ownerSVGElement.setAttribute('viewBox',`${mapAt.x-11} ${mapAt.y-11} 22 22`)
  arrow.setAttribute('transform',`translate(${mapAt.x} ${mapAt.y}) rotate(${-player.yaw*180/Math.PI})`)
  document.getElementById('region-weather').textContent=`${weather} · X ${player.x.toFixed(2)} Z ${player.z.toFixed(2)}`
  const aim=document.getElementById('region-aim')
  aim.hidden=!aiming
  for(const slot of app.querySelectorAll('[data-ball-count]')){
    const id=slot.dataset.ballCount
    slot.textContent=group().inventory[id]
    slot.parentElement.setAttribute('aria-pressed',String(id===selected))
    slot.parentElement.disabled=!group().inventory[id]
  }
  document.getElementById('region-target').textContent=pokemon ? `${pokemon.species} · ${ball} × ${group().inventory[selected]} · ${odds}%` : `${ball} × ${group().inventory[selected]}`
  const tracked=trackedPoint()
  const bearing=tracked?['N','NE','E','SE','S','SW','W','NW'][(Math.round(Math.atan2(tracked.x-player.x,player.z-tracked.z)/(Math.PI/4))+8)%8]:''
  document.getElementById('region-nearby').textContent=tracked ? `◆ ${tracked.name??regionById[tracked.regionId].name} · X ${tracked.x.toFixed(2)} Z ${tracked.z.toFixed(2)} · ${Math.round(distance(player,tracked))} m ${bearing}` :
    detected ? `Wild ${detected.species} nearby` : ''
  document.getElementById('region-prompt').textContent=effect ? (effect.result ? '' : 'Capture in progress…') : nearby ? `[E] ${nearby.label}` : ''
  const mapPlayer=app.querySelector('[data-overlay-you]')
  if(mapPlayer) {const p=atlasPosition(player.x,player.z);mapPlayer.setAttribute('cx',p.x);mapPlayer.setAttribute('cy',p.y)}
}
function showWorldOverlay(name) {
  worldOverlay=name
  const element=document.getElementById('region-overlay')
  if(!element) return
  element.hidden=!name
  if(!name) {element.innerHTML='';return}
  const close=button('Resume','world-close')
  if(name==='map') {
    const location=group().location
    element.innerHTML=`<section class="atlas-overlay"><header><h2>Christmas Region</h2><div class="buttons">${button('Zoom −','map-zoom','out')}${button('Zoom +','map-zoom','in')}${close}</div></header>
      <div class="world-atlas"><svg viewBox="0 0 100 66.667" aria-label="Illustrated Christmas Region map">${mapMarkers(true)}
      <circle data-overlay-you cx="${atlasPosition(lastWorldFrame?.player.x??0,lastWorldFrame?.player.z??0).x}" cy="${atlasPosition(lastWorldFrame?.player.x??0,lastWorldFrame?.player.z??0).y}" r="1.2" fill="#fff3a2" stroke="#247d68" stroke-width=".55"/></svg></div>
      <p><small>${trackedPoint()?`Route · ${findRoute(location,trackedPoint().regionId??trackedPoint().id).cost} route cost · ${esc(state.weather[trackedPoint().regionId??trackedPoint().id]??'')}`:'Select a landmark or enter coordinates from PokéSocial.'}</small></p>
      <form id="waypoint" class="buttons">
      ${['x','y','z'].map(axis=>`<label>${axis.toUpperCase()}<input type="number" step="any" name="${axis}" required value="${manualWaypoint?.[axis]??''}"></label>`).join('')}
      <button>Track coordinates</button>${button('Clear waypoint','clear-waypoint')}</form></section>`
    applyMapPosition()
  } else if(name==='inventory') {
    element.innerHTML=`<section><header><h2>Quick inventory</h2>${close}</header><div class="world-bag">${Object.entries(ballLabels).map(([id,label])=>button(`${label} × ${group().inventory[id]}`,'world-ball',id,group().inventory[id]?'':'disabled')).join('')}</div></section>`
  } else {
    element.innerHTML=`<section><header><h2>Exploration settings</h2>${close}</header><p>WASD or arrows to move, Shift to sprint, Space to jump. Press F to aim and use the arrow keys to move the reticle. Press R to throw and 1–3 to select a ball. Drag or click the scene to rotate the camera outside aim mode. E interacts, Tab opens the bag, and M opens the map.</p>
      <label>Graphics<select id="world-quality">${['low','medium','high'].map(value=>`<option ${worldQuality===value?'selected':''}>${value}</option>`).join('')}</select></label>
      <label>Mouse sensitivity<input type="range" id="world-sensitivity" min=".35" max="2.5" step=".05" value="${worldSensitivity}"></label>${Object.entries(worldAudio).map(([name,value])=>`<label>${name[0].toUpperCase()+name.slice(1)} volume<input type="range" data-world-audio="${name}" min="0" max="1" step=".05" value="${value}"></label>`).join('')}${button(station === 'admin' ? 'Sign out' : 'Change group','logout')}</section>`
  }
}

function mart() {
  const selected=state.market.filter(p=>cart[p.id])
  const total = state.market.reduce((sum, p) => sum + p.price * (cart[p.id]?.quantity ?? 0), 0)
  return `<div class="shop-counter">${panel('Market catalogue', `<p>Group discounts are applied at checkout.</p><div class="grid cards">${state.market.map((p,i) => `<article class="card product"><div class="product-icon" aria-hidden="true">${i<3?`<span class="market-ball" style="--ball:${['#bf3b55','#386db9','#4e4b6d'][i]}"></span>`:['♨','✧','❧','◈'][i-3]}</div><h3>${esc(p.name)}</h3><p><strong>${p.price}</strong> coins · ${p.stock} left <span class="price-${p.price>p.base?'up':p.price<p.base?'down':'flat'}">${p.price>p.base?'↑':p.price<p.base?'↓':'–'}</span></p>
    <small>${p.sold} sold · Forecast ${p.forecast.toFixed(1)} units per 2 min</small><details><summary>Price history</summary>${p.history.length ? p.history.slice(-5).map(point => `<p>${time(point.at)} · ${point.price} coins</p>`).join('') : '<p>Waiting for the first market update.</p>'}</details>
    <div class="buttons">${button('−', 'cart-remove', p.id, `aria-label="Remove ${esc(p.name)}" ${cart[p.id] ? '' : 'disabled'}`)}<strong>${cart[p.id]?.quantity ?? 0}</strong>${button('+', 'cart-add', p.id, `aria-label="Add ${esc(p.name)}" ${(cart[p.id]?.quantity ?? 0) >= p.stock ? 'disabled' : ''}`)}</div></article>`).join('')}</div>
    `)}<aside class="shop-attendant"><img src="/shop-attendant.webp" alt="PokéMart attendant at the Christmas market"><div><h2>Shopping cart</h2>
    ${selected.length?`<ul class="activity">${selected.map(p=>`<li>${esc(p.name)}<strong>× ${cart[p.id].quantity}</strong></li>`).join('')}</ul>`:empty('Your cart is empty.')}
    <div class="checkout"><strong>${total} coins</strong>${button('Checkout', 'buy', '', total ? '' : 'disabled')}</div>${confirmation?.action === 'buy' ? groupConfirmation('Confirm purchase') : ''}</div></aside></div>`
}

function researchResult() {
  if (researchQuestion === 'market') {
    const items = [...state.market].filter(p => p.forecast > 0).sort((a,b) =>
      a.stock / a.forecast - b.stock / b.forecast)
    return `<p>Demand forecast · Exponential smoothing estimates units sold per two minutes.</p>${items.length ?
      `<ul class="activity">${items.slice(0,3).map(p => `<li>${esc(p.name)} <span>${(2 * p.stock / p.forecast).toFixed(1)} min of stock</span></li>`).join('')}</ul>` :
      empty('Waiting for sales data.')}`
  }
  if (researchQuestion === 'route') {
    const nearest = places.filter(p => p.id !== group().location && state.population[p.id] > 0)
      .map(p => ({ place: p, route: findRoute(group().location, p.id) })).sort((a,b) => a.route.cost - b.route.cost)[0]
    return `<p>Weighted shortest path · Compares routes using route costs.</p>${nearest ?
      `<p>${nearest.place.name} · ${nearest.route.cost} route cost</p>` : empty('All nearby habitats are depleted.')}`
  }
  return `<p>Type effectiveness · Screens public captures for potential super-effective STAB. Coverage moves and battle outcomes are separate.</p>${
    state.recommendations.length ? `<ul class="activity">${state.recommendations.slice(0,3).map(p =>
      `<li>${esc(p.sighting.species)} <span>${p.matchups}/${p.observed} favorable type matchups · ${esc(p.sighting.type)} · ${esc(p.sighting.rarity)} · ${esc(placeById[p.id].name)} · X ${p.sighting.x.toFixed(2)} Y ${p.sighting.y.toFixed(2)} Z ${p.sighting.z.toFixed(2)}
      ${p.ball ? ` · ${esc(ballLabels[p.ball.ball])} · ${Math.round(p.ball.chance*100)}% · ${p.estimatedCost} expected coins` : ' · No affordable ball'}</span>
      <small>${p.advantages.map(target=>`${esc(target.species)} Lv. ${target.level} ×${target.multiplier}`).join(', ')}</small></li>`).join('')}</ul>` :
      empty('No type advantage identified from the current public catches.')}`
}

function habitatAtlas() {
  const place=regionById[habitat]
  return `<div class="habitat-atlas"><div class="atlas-plots">${regions.map(zone=>
    button(esc(zone.name),'intel-habitat',zone.id,`aria-pressed="${habitat===zone.id}"`)).join('')}</div><div class="atlas-detail">${sprite(place)}<div><strong>${esc(place.name)}</strong>
    <p>${esc(place.species)} · ${state.population[place.id]} available</p>
    <p>${findRoute(group().location,place.id).cost} route cost · ${esc(place.weather)}</p>
    ${button('Recommend to group','recommend',place.id,group().credits&&state.population[place.id]?'':'disabled')}</div></div></div>`
}
function intelligence() {
  const g = group()
  return scoutPanel() + `<div class="grid two">${panel('Habitat intelligence', `<p>${g.credits} credits · One credit per recommendation</p><div class="grid cards">${places.map(place => `<article class="card">${sprite(place)}<h3>${place.species}</h3><p>${place.name} · ${place.type}</p><meter min="0" max="24" value="${state.population[place.id]}">${state.population[place.id]}</meter><p>${state.population[place.id]} available · ${findRoute(g.location, place.id).cost} route cost</p>${button('Recommend to group', 'recommend', place.id, g.credits && state.population[place.id] ? '' : 'disabled')}</article>`).join('')}</div>`)}
    <div>${panel('Habitat atlas',habitatAtlas())}${panel('Research desk', `<label>Research question<select id="research-question">
    <option value="counter" ${researchQuestion === 'counter' ? 'selected' : ''}>What should we catch to counter rivals?</option>
    <option value="market" ${researchQuestion === 'market' ? 'selected' : ''}>Which supplies could run low?</option>
    <option value="route" ${researchQuestion === 'route' ? 'selected' : ''}>What is the cheapest destination?</option>
    </select></label>${researchResult()}`)}
    ${panel('Competitor summary', state.rivals.map(rival => `<article class="card"><h3>${esc(rival.name)}</h3><p>${Object.keys(rival.types).length?`<span class="rival-chart">${Object.entries(rival.types).map(([type,count])=>`<span>${esc(type)}</span><meter aria-label="${esc(type)}" min="0" max="${Math.max(1,...Object.values(rival.types))}" value="${count}">${count}</meter><span>${count}</span>`).join('')}</span>`:'No public catches to analyze yet.'}`+ `</p></article>`).join(''))}${panel('Market watch', `<ul class="activity">${state.market.map(p => `<li>${esc(p.name)} <span>${p.price} coins · ${p.sold} sold</span></li>`).join('')}</ul>`)}${panel('Sent recommendations', activity(g.activity.filter(e => e.kind === 'recommendation')))}</div></div>`
}

function social() {
  const tabs=`<nav aria-label="PokéSocial feeds">${[['sightings','Pokémon Sightings'],['achievements','Group Achievements'],['community','Community Updates'],['events','World Events']].map(([id,label])=>button(label,'social-feed',id,`aria-pressed="${socialTab===id}"`)).join('')}</nav>`
  if(socialTab==='sightings') return tabs+panel('Pokémon Sighting Network',sightingCards())
  if(socialTab==='events') return tabs+panel('World Events',`<p>${esc(state.announcement)}</p>`+sightingCards())
  const posts=state.feed.filter(post=>socialTab==='community'?!post.verified:post.verified)
  const credentials=()=>`<div class="buttons">${groupInput()}${groupPinInput()}</div>`
  const publish=socialTab==='community' ? panel('Post an update',`<form data-social-action="publish" class="stack">
    <label>Community update<textarea name="caption" minlength="5" maxlength="180" required></textarea></label>
    ${credentials()}<button>Post as group</button></form>`) : ''
  return tabs+publish+panel(socialTab==='community'?'Community feed':'Verified achievements',
    posts.map(post=>`<article class="card post"><header><strong>${esc(post.group)}</strong><time>${time(post.at)}</time></header>
    <h3>${esc(post.text)}</h3><p>${esc(post.caption)}</p>
    <details class="social-comments"><summary>♡ ${post.likes.length} · ${post.comments?.length??0} comments</summary>
    ${(post.comments??[]).map(c=>`<p><strong>${esc(c.group)}</strong> ${esc(c.text)}</p>`).join('')}
    <form data-social-action="comment" data-post="${esc(post.id)}" class="stack">
    ${credentials()}<label>Comment<input name="text" maxlength="160"></label>
    <div class="buttons"><button>Reply</button><button name="action" value="like">Like</button></div></form></details></article>`).join('') || empty('No posts yet.'))
}

function missions(readonly = false) {
  const g = group()
  const active = g ? Object.values(g.missions).filter(status => status === 'active').length : 0
  return panel('Christmas quest board', `${g ? `<p class="quest-capacity">${3-active} of 3 active mission slots available</p>` : ''}<div class="quest-list">${state.quests.filter(q => !readonly || g?.missions[q.id]).map(q => {
    const status = g?.missions[q.id]
    const canAccept = !readonly && !status && q.available
    const confirming = canAccept && confirmation?.action === 'accept' && confirmation.id === q.id
    return `<article class="card quest"><span class="quest-emblem" aria-hidden="true">✦</span><div class="quest-copy">
      <h3>${esc(q.title)}</h3><p>${esc(q.description)}</p><p>${esc(placeById[q.location].name)} · ${q.coins} coins · ${q.points} points</p>
    </div><div class="quest-action"><span class="tag">${esc(status ?? (q.available ? 'Available' : 'Asset unavailable'))}</span>
    ${canAccept && !confirming ? button('Accept mission', 'accept', q.id) : ''}</div>
    ${confirming ? `<div class="quest-confirmation">${groupConfirmation('Confirm mission')}</div>` : ''}
    </article>`
  }).join('') || empty('No active missions.')}</div>`)
}

let arenaMatchId
function arena() {
  const names=id=>esc(state.standings.find(group=>group.id===id)?.name??'Group#'+id)
  const pairings=state.matches.filter(match=>['awaiting-registration','scheduled'].includes(match.status))
  const selected=pairings.find(match=>match.id===arenaMatchId)??pairings[0]
  const completed=state.matches.filter(match=>match.status==='complete').toReversed()
  const matchup=selected ? `<label>Official matchup<select id="arena-matchup">
    ${pairings.map(match=>`<option value="${esc(match.id)}" ${selected.id===match.id?'selected':''}>Round ${match.round??'—'} · ${match.groups.map(names).join(' vs. ')}</option>`).join('')}
    </select></label>
    <div class="versus"><span>${names(selected.groups[0])}</span><abbr title="versus">VS</abbr><span>${names(selected.groups[1])}</span></div>
    <p>${selected.status==='scheduled'?'Battle open. Use your registered team on Pokémon Showdown.':'Both groups must register their active Trainer lineups for this matchup.'}</p>
    <div class="grid two">${selected.groups.map(id=>{
      const ready=selected.ready.includes(id)
      return `<section class="card"><h3>${names(id)}</h3><span class="tag">${ready?'Ready':'Awaiting registration'}</span>
        <form data-arena-entry="${id}" data-match="${esc(selected.id)}" class="stack">
          ${!ready?'<label>Pokémon Showdown username<input name="username" required maxlength="18"></label>':''}
          ${groupPinInput()}
          <div class="buttons">${ready?`<button name="action" value="arena-team">Download team TXT</button>
          ${selected.status!=='scheduled'?'<button name="action" value="withdraw">Withdraw</button>':''}`:'<button name="action" value="register">Register lineup</button>'}</div>
        </form></section>`
    }).join('')}</div>` : empty('No official matchups yet. The referee publishes the round-robin schedule.')
  return `<div class="grid two">${panel('Arena lobby',matchup+`<div class="buttons"><a class="button" href="https://play.pokemonshowdown.com/" target="_blank" rel="noopener noreferrer">Open Pokémon Showdown</a>
    <a class="button" href="/admin#arena-refereeing">Referee console</a></div>`)}
    ${panel('Battle results', completed.length ? `<ul class="activity">${completed.map(match=>`<li>
      <span>${match.groups.map(names).join(' vs. ')}</span><strong>Winner · ${names(match.winner)}</strong></li>`).join('')}</ul>` : empty('No official results yet.'))}</div>`
}

function leaderboardTable() {
  const entries=state.standings.filter(group=>group.eventRegistered)
  return `<div class="table-wrap"><table><thead><tr><th>Rank</th><th>Group</th><th>Catches</th><th>Reputation</th><th>Points</th></tr></thead><tbody>${entries.map((g,i) => `<tr><td>${g.rank ?? i + 1}</td><th scope="row">${esc(g.name)}</th><td>${g.caught}</td><td>${g.reputation}</td><td><strong>${g.points}</strong></td></tr>`).join('')}</tbody></table></div>`
}
function updateCountdown() {
  const element=document.getElementById('countdown')
  if(!element) return
  const status=state.competition?.status
  if(status==='paused'||status==='ended'){element.textContent=status==='paused'?'Competition paused':'Final standings';return}
  const start=config.startsAt>Date.now()?config.startsAt:null
  const end=state.competition?.endsAt
  if(!start&&!end){element.textContent='Event underway';return}
  const minutes=Math.max(0,Math.ceil(((start??end)-Date.now())/60000))
  if(!minutes){element.textContent='Time elapsed';return}
  const hours=Math.floor(minutes/60)
  const days=Math.floor(hours/24)
  element.textContent=(start?'Starts in ':'Time left ')+[days?`${days}d`:'',hours%24?`${hours%24}h`:'',`${minutes%60}m`].filter(Boolean).join(' ')
}
function leaderboard() {
  const leader=state.standings.find(group=>group.eventRegistered)
  const spotlight=leader?.points ? `<div class="champion-spotlight"><span class="group-emblem" aria-hidden="true">♛</span><div><small>Current leader · ${leader.points} points</small><h2>${esc(leader.name)}</h2></div></div>` : ''
  const eventDate=config.startsAt ? new Intl.DateTimeFormat('en-PH',{dateStyle:'long',timeStyle:'short',timeZone:'Asia/Manila'}).format(config.startsAt) : 'December 17, 2026'
  return `<p>Scoring · 20 points per unique species, mission rewards, and 300/50 per official win/loss. Championship order uses wins, head-to-head, verified knockout differential, mission points, then total points.</p><div class="championship-date"><span>Pokémon Day IV · ${esc(eventDate)}</span><strong id="countdown"></strong></div>`+spotlight+panel('Championship standings', leaderboardTable(), 'standings')+
    (state.feed.length ? panel('Verified achievements',`<ul class="activity">${state.feed.slice(0,4).map(post=>`<li>${esc(post.text)}<small>${esc(post.group)}</small></li>`).join('')}</ul>`) : '')
}
function admin() {
  const updates=state.market.flatMap(item=>item.history.map(entry=>entry.at))
  const groupControls=panel('Group credentials and starting resources',`<form id="configure-group" class="stack"><label>Group number<input type="number" name="group" min="1" required></label>${groupPinInput()}<button>Assign or reset group PIN</button></form>
    <form id="starting-resources" class="stack">${Object.entries(state.starting).map(([key,value])=>`<label>${({coins:'PokéCoins',pokeball:'Poké Balls',greatball:'Great Balls',ultraball:'Ultra Balls',rarecandy:'Rare Candies'})[key]}<input type="number" name="${key}" min="0" max="100000" required value="${value}"></label>`).join('')}<button>Save starting resources</button></form>
    <form id="reset-pre-event" class="stack"><label>Group number<input type="number" name="group" min="1" required></label><label>Type RESET PRE-EVENT<input name="confirmation" required></label><button>Reset unused group</button></form>`)
  const readiness=panel('Event readiness',`<p>${state.eligibleModelCount} verified 3D Pokémon available for sightings.</p>
    <p>${state.standings.filter(entry=>entry.eventRegistered).length} groups registered in Trainer.</p>
    <p>${esc(state.storage??'Memory')} event storage.</p>`)
  const groupName = id => esc(state.standings.find(row=>row.id===id)?.name ?? 'Group#' + id)
  const registered=state.standings.filter(entry=>entry.registered).map(entry=>`<option value="${entry.id}">${esc(entry.name)}</option>`).join('')
  const refereeing=`<section id="arena-refereeing" class="panel"><h2>Winter Arena refereeing</h2>
    <form id="schedule-tournament" class="stack"><label>Simultaneous battles<input name="capacity" type="number" min="1" max="64" value="3" required></label><button>Generate round-robin schedule</button></form>
    ${state.matches.filter(match=>match.status==='awaiting-registration').map(match=>`<p>Round ${match.round} · ${match.groups.map(groupName).join(' vs. ')} · Awaiting registration</p>`).join('')}
    <form id="pair" class="stack"><label>Group one<select name="first">${registered}</select></label>
    <label>Group two<select name="second">${registered}</select></label>
    <button ${state.registrations.length<2?'disabled':''}>Schedule battle</button></form>
    ${state.matches.filter(match=>match.status==='scheduled').map(match=>`<article class="card">
      <h3>${match.groups.map(groupName).join(' vs. ')}</h3>
      <form data-record-match class="stack"><input type="hidden" name="id" value="${esc(match.id)}">
      <label>Winner<select name="winner" required><option value="">Choose a group</option>
        ${match.groups.map(id=>`<option value="${id}">${groupName(id)}</option>`).join('')}</select></label>
      ${match.groups.map(id=>`<p>${groupName(id)} · ${esc(match.rosters?.[id]?.username??'Unknown username')}</p>
      <label>${groupName(id)} opposing Pokémon knocked out<input type="number" name="ko-${id}" min="0" max="3" required></label>`).join('')}
      <label>Showdown replay or referee match reference<input name="reference" required maxlength="300"></label>
      <button>Declare winner</button></form></article>`).join('')}
    ${state.matches.filter(match=>match.status==='complete').toReversed().map(match=>`<p>${match.groups.map(groupName).join(' vs. ')} · Winner: <strong>${groupName(match.winner)}</strong></p>`).join('')}
  </section>`
  const spawning=panel('Sighting operations',`<p>${state.spawnMetrics.published} published · ${state.spawnMetrics.caught} captures / ${state.spawnMetrics.attempts} attempts</p>
    <p>${Object.entries(state.spawnMetrics.rarities).map(([rarity,count])=>esc(rarity)+' '+count).join(' · ')}</p>
    <form id="spawn-settings" class="stack"><label>Minimum seconds between sightings<input name="minSeconds" type="number" min="5" max="600" value="${state.spawnSettings.minSeconds}" required></label>
    <label>Maximum seconds between sightings<input name="maxSeconds" type="number" min="5" max="600" value="${state.spawnSettings.maxSeconds}" required></label><button>Save spawn settings</button></form>`)
  const timing=panel('Competition timing',`<p>${esc(state.competition.phase)} · ${esc(state.competition.status)}</p><form id="competition" class="stack">
    <label>Action<select name="command"><option value="end-matches-start-exploration">End all matches &amp; start exploration</option><option value="start">Start / reopen exploration</option><option value="end-exploration">End exploration</option><option value="preparation">Final preparation</option><option value="tournament">Official tournament</option><option value="pause">Pause</option><option value="resume">Resume</option><option value="end">End</option></select></label>
    <label>Duration for start, in minutes<input name="minutes" type="number" min="1" max="1440" value="120"></label><button>Apply</button></form>`)
  return `<div class="grid two">${panel('Event controls', `<form id="announce" class="stack"><label>World announcement<input name="message" maxlength="220" value="${esc(state.announcement)}"></label><button>Publish announcement</button></form><div class="buttons">${button('Run market update', 'market')}</div>`)}
  ${readiness}${groupControls}${timing}${spawning}${refereeing}${panel('Market automation', `<p>${updates.length?`Last price update · ${time(Math.max(...updates))}`:'Waiting for the first price update.'}</p><p>${state.market.length} tracked products</p>`)}${panel('Station monitoring', `<ul class="activity">${(state.stationMonitoring??[]).map(row=>`<li>${esc(stations[row.station][0])}<span class="tag">${row.online} connected</span></li>`).join('')}</ul>`)}${panel('Arena registrations', `<ul class="activity">${state.registrations.map(r => `<li>${esc(r.group)} <span>${esc(r.username)}</span></li>`).join('')}</ul>`)}</div>${panel('Event audit', activity(state.audit.map(e => ({ ...e, message: `${e.group}: ${e.message}` }))))}`
}

function render() {
  if (running) return
  const loggedIn = state.role === station
  const views = { trainer, exploration, pokemart: mart, intelligence, pokesocial: social, missions, arena, admin, leaderboard }
  const toolbar=`<div class="toolbar">${loggedIn && !['trainer','exploration'].includes(station) ? button(station === 'admin' ? 'Sign out' : 'Change group','logout') : ''}</div>`
  app.innerHTML=loggedIn || station==='leaderboard' || sharedCounter || publicStation ? hero()+toolbar+views[station]() :
    `<div class="entry-screen"><div>${hero()}</div>${signIn()}</div>`
  if(station==='leaderboard') updateCountdown()
  if (app.querySelector('#course') && !courseError) {
    running = true
    const canvas=app.querySelector('#course')
    Promise.all([import('./course.js'),worldAction('world-start',{})]).then(async ([{launchRegion},initial])=>{
      if(!canvas.isConnected) return
      state=initial
      updateWorldAccount()
      course=await launchRegion(canvas,initial,{
        async checkpoint(data) {
          const next=await worldAction('world-step',data)
          if(canvas.isConnected) receiveWorld(next)
          return next
        },
        onFrame:worldFrame,
        onNotice:flash,
        onOverlay:showWorldOverlay,
      })
      if(worldQuality!=='medium') course?.setting('quality',worldQuality)
      if(worldSensitivity!==1) course?.setting('sensitivity',worldSensitivity)
    }).catch(error=>{
      if(!canvas.isConnected) return
      running=false
      courseError=true
      flash(error.message || 'The 3D scene could not load. Check WebGL and try again.',true)
      render()
    })
  }
}

async function perform(action, data = {}) {
  if (busy) return false
  busy = true
  try {
    state = await api('action', { action, data, key: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}` })
    if (action === 'buy') {
      cart = {}
      document.body.dataset.confirmedPurchase=''
      setTimeout(()=>delete document.body.dataset.confirmedPurchase,700)
    }
    if (action === 'lineup') {editing=undefined;formationEdits={};formationOrder=[]}
    flash(action === 'catch' || action === 'buy' ? group().activity[0]?.message : 'Updated.')
    render()
    return true
  } catch (error) { flash(error.message, true); return false }
  finally { busy = false }
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

app.addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(event.target)
  const data = Object.fromEntries(form)
  if(event.submitter?.name==='create') data.create=true
  if (event.target.id==='scout') {
    if (busy) return
    busy=true
    try { scoutProfile=await api('scout?group='+encodeURIComponent(data.group));render() }
    catch(error) { flash(error.message,true) }
    finally { busy=false }
    return
  }
  if (['login', 'group-session'].includes(event.target.id)) {
    if (busy) return
    busy = true
    try {
      const result = await api(event.target.id, { ...data, station })
      token = result.token
      sessionStorage.setItem(sessionKey, token)
      state = result.state
      render()
    } catch (error) { flash(error.message, true) }
    finally { busy = false }
    return
  }
  if (event.target.dataset.arenaEntry) {
    if(busy) return
    busy=true
    try {
      const action=event.submitter?.value||'register'
      const matchId=event.target.dataset.match
      const result=await api('group-action',{
        group:'Group#'+event.target.dataset.arenaEntry,pin:data.pin,action,key:makeRequestKey(),
        data:{username:data.username,matchId},
      })
      state=result.state
      arenaMatchId=matchId
      if(action==='arena-team') download('crown-arena-team.txt',result.team,'text/plain')
      else flash(action==='register'?'Lineup registered for '+result.group+'.':'Registration withdrawn.')
      render()
    } catch(error) {flash(error.message,true)}
    finally {busy=false}
    return
  }
  if (event.target.dataset.socialAction) {
    if(busy) return
    busy=true
    try {
      const action=event.submitter?.value==='like'?'like':event.target.dataset.socialAction
      const result=await api('group-action',{
        group:data.group,pin:data.pin,action,key:makeRequestKey(),
        data:{id:event.target.dataset.post,text:data.text,caption:data.caption},
      })
      state=result.state
      flash('Updated as '+result.group+'.')
      render()
    } catch(error) { flash(error.message,true) }
    finally { busy=false }
    return
  }
  if (event.target.id === 'group-confirmation') {
    if (busy || !confirmation) return
    busy = true
    const action = confirmation.action
    try {
      const result = await api('group-action', {
        group: data.group, pin:data.pin, action, data: confirmation.data,
        key: confirmation.key,
      })
      state = result.state
      if (action === 'buy') cart = {}
      confirmation = undefined
      flash(action === 'buy' ? `Purchased for ${result.group}. Balance: ${result.coins} PokéCoins.` : `Mission accepted for ${result.group}.`)
      render()
    } catch (error) {
      if (action === 'buy' && error.message.startsWith('Prices changed')) {
        state = await api('state')
        for (const product of state.market) if (cart[product.id]) cart[product.id].price = product.price
        confirmation = undefined
        render()
      }
      flash(error.message, true)
    } finally { busy = false }
    return
  }
  if(event.target.id==='waypoint') {
    const point=Object.fromEntries(['x','y','z'].map(axis=>[axis,Number(data[axis])]))
    const region=regionAt(point)
    if (!region || !Object.values(point).every(Number.isFinite) || waypointClosed(point)) {
      flash('This waypoint is outside a habitat or its sighting has closed.',true)
      return
    }
    trackedLocation=undefined
    manualWaypoint={...point,regionId:region.id,name:'Waypoint'}
    course?.track(manualWaypoint)
    showWorldOverlay('map')
    return
  }
  if(event.target.id==='configure-group') {await perform('configure-group',{...data,group:Number(data.group)});return}
  if(event.target.id==='level') {await perform('level',{...data,quantity:Number(data.quantity)});return}
  if(event.target.id==='pair') {await perform('pair',{first:Number(data.first),second:Number(data.second)});return}
  if(event.target.hasAttribute('data-record-match')) {await perform('record-match',{id:data.id,reference:data.reference,winner:Number(data.winner),knockouts:Object.fromEntries(Object.entries(data).filter(([key])=>key.startsWith('ko-')).map(([key,value])=>[key.slice(3),Number(value)]))});return}
  if(event.target.dataset.comment) { await perform('comment',{id:event.target.dataset.comment,text:data.text});return }
  if (event.target.id === 'lineup') {
    const checked=form.getAll('ids')
    const ids=[...formationOrder.filter(id=>checked.includes(id)),...checked.filter(id=>!formationOrder.includes(id))]
    const edits=Object.fromEntries(ids.flatMap(id=>{
      const moves=String(form.get(`moves-${id}`)??'').trim()
      const item=form.get(`item-${id}`)
      return moves||item?[[id,{moves,...(item?{item:item==='none'?'':item}:{})}]]:[]
    }))
    await perform('lineup',{ids,name:data.name,id:editing,text:data.text,edits})
    return
  }
  await perform(event.target.id, data)
})

app.addEventListener('pointerdown',event=>{
 const map=event.target.closest('.world-atlas')
 if(!map || event.target.closest('[data-action]') || mapZoom===1) return
 mapGesture={x:event.clientX,y:event.clientY,id:event.pointerId}
 map.setPointerCapture(event.pointerId)
})
app.addEventListener('pointermove',event=>{
 if(!mapGesture || mapGesture.id!==event.pointerId) return
 const map=event.target.closest('.world-atlas')
 if(!map) return
 const maxX=map.clientWidth*(mapZoom-1)/2,maxY=map.clientHeight*(mapZoom-1)/2
 mapPan={x:Math.max(-maxX,Math.min(maxX,mapPan.x+event.clientX-mapGesture.x)),y:Math.max(-maxY,Math.min(maxY,mapPan.y+event.clientY-mapGesture.y))}
 mapGesture={x:event.clientX,y:event.clientY,id:event.pointerId};applyMapPosition()
})
app.addEventListener('lostpointercapture',()=>{mapGesture=null})
app.addEventListener('keydown',event=>{
 const pin=event.target.closest('.atlas-pin')
 if(pin && ['Enter',' '].includes(event.key)){event.preventDefault();pin.dispatchEvent(new MouseEvent('click',{bubbles:true}))}
})
app.addEventListener('dragstart',event=>{
  const card=event.target.closest('[data-owned]')
  if(card) event.dataTransfer.setData('text/plain',card.dataset.owned)
})
app.addEventListener('dragover',event=>{if(event.target.closest('.team-slots')) event.preventDefault()})
app.addEventListener('drop',event=>{
  const slot=event.target.closest('.team-slots')
  if(!slot) return
  event.preventDefault()
  const form=slot.closest('form')
  const input=[...form.querySelectorAll('input[name="ids"]')].find(field=>field.value===event.dataTransfer.getData('text/plain'))
  if(!input) return
  if(!input.checked && form.querySelectorAll('input[name="ids"]:checked').length>=ARENA_TEAM_SIZE) {
    flash('A saved lineup can have up to three Pokémon.',true)
    return
  }
  input.checked=true
  const requested=Number(event.target.closest('[data-slot]')?.dataset.slot)
  formationOrder=formationOrder.filter(id=>id!==input.value)
  formationOrder.splice(Number.isFinite(requested)?requested:formationOrder.length,0,input.value)
  updateTeamSlots(form)
})
app.addEventListener('change', event => {
  if(event.target.id==='arena-matchup') {arenaMatchId=event.target.value;render();return}
  if(event.target.matches('#lineup input[name=ids]')) {
    if(event.target.form.querySelectorAll('input[name=ids]:checked').length>ARENA_TEAM_SIZE) {event.target.checked=false;flash('A saved lineup can have up to three Pokémon.',true)}
    updateTeamSlots(event.target.form)
  }
  if (event.target.id === 'research-question') { researchQuestion = event.target.value; render() }
  if (event.target.id === 'world-quality') {worldQuality=event.target.value;course?.setting('quality',worldQuality)}
})
app.addEventListener('input', event => {
  if(event.target.name?.startsWith('moves-')||event.target.name?.startsWith('item-')){
    const length=event.target.name.startsWith('moves-')?6:5
    const id=event.target.name.slice(length)
    formationEdits[id]??={}
    formationEdits[id][length===6?'moves':'item']=event.target.value
  }
  if (event.target.dataset.worldAudio) {const name=event.target.dataset.worldAudio;worldAudio[name]=Number(event.target.value);course?.setting(name,worldAudio[name])}
  if (event.target.id === 'world-sensitivity') {worldSensitivity=Number(event.target.value);course?.setting('sensitivity',worldSensitivity)}
  if (event.target.id === 'filter-pokemon') for (const card of app.querySelectorAll('[data-search]')) card.hidden = !card.dataset.search.includes(event.target.value.toLowerCase())
})
app.addEventListener('pointerdown', event => {
  const element = event.target.closest('[data-hold]')
  if (!element) return
  element.setPointerCapture(event.pointerId)
  course?.set(element.dataset.hold, true)
})
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) app.addEventListener(name, event => {
  const element = event.target.closest('[data-hold]')
  if (element) course?.set(element.dataset.hold, false)
})
app.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]')
  if (!target || busy) return
  const { action, id } = target.dataset
  switch (action) {
    case 'tab': tab = id; render(); if (id !== 'Overview') app.querySelector('.tabs')?.scrollIntoView({block:'start'}); break
    case 'retry-scene': courseError = false; render(); break
    case 'world-map': course?.overlay('map'); break
    case 'world-inventory': course?.overlay('inventory'); break
    case 'world-pause': course?.overlay('pause'); break
    case 'world-close': course?.overlay(null); break
    case 'world-aim': course?.aiming(); break
    case 'world-throw': course?.throwBall(); break
    case 'world-interact': course?.interact(); break
    case 'social-feed': socialTab=id; render(); break
    case 'map-zoom': mapZoom=Math.max(1,Math.min(4,mapZoom+(id==='in'?.35:-.35))); if(mapZoom===1)mapPan={x:0,y:0}; applyMapPosition(); break
    case 'clear-waypoint': manualWaypoint=undefined; trackedLocation=undefined; course?.track(null); showWorldOverlay('map'); break
    case 'world-track': manualWaypoint=undefined; trackedLocation=id; course?.track(trackedPoint()); if(worldOverlay) showWorldOverlay('map'); break
    case 'world-ball': course?.select(id); course?.overlay(null); break
    case 'intel-habitat': habitat=id; render(); break
    case 'cancel-confirmation': confirmation = undefined; render(); break
    case 'accept': {
      confirmation = {action:'accept', id, data:{id}, key:crypto.randomUUID?.() ?? `mission-${Date.now()}-${Math.random().toString(36).slice(2)}`}
      render()
      app.querySelector('#group-confirmation input')?.focus()
      break
    }
    case 'cart-add': {
      confirmation = undefined
      const product = state.market.find(p => p.id === id)
      cart[id] = { quantity: (cart[id]?.quantity ?? 0) + 1, price: product.price }
      render()
      break
    }
    case 'cart-remove':
      confirmation = undefined
      if (cart[id]?.quantity > 1) cart[id].quantity--
      else delete cart[id]
      render()
      break
    case 'buy': {
      const prices = Object.fromEntries(Object.entries(cart).map(([key, p]) => [key, p.price]))
      const basket = Object.fromEntries(Object.entries(cart).map(([key, p]) => [key, p.quantity]))
      if (Object.keys(prices).some(key => prices[key] !== state.market.find(p => p.id === key)?.price)) {
        for (const key of Object.keys(prices)) cart[key].price = state.market.find(p => p.id === key).price
        flash('Prices changed. Review the new total and select Checkout again.', true)
        render()
        break
      }
      confirmation = {action:'buy', data:{prices, cart:basket}, key:crypto.randomUUID?.() ?? `checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`}
      render()
      app.querySelector('#group-confirmation input')?.focus()
      break
    }
    case 'duplicate': {
      const team = group().lineups.find(t => t.id === id)
      await perform('lineup', { name: `${team.name.slice(0,38)} Copy`, ids: team.ids, text: team.text })
      break
    }
    case 'edit-lineup': editing = id || undefined; formationEdits={}; formationOrder=group().lineups.find(team=>team.id===id)?.ids.slice()??[]; render(); break
    case 'registered-team': download('crown-arena-team.txt', group().registration.text, 'text/plain'); break
    case 'txt':
    case 'csv':
    case 'copy': {
      const team = group().lineups.find(t => t.id === id)
      const { text, csv } = team
      if (action === 'copy') {
        try { await navigator.clipboard.writeText(text); flash('Team copied.') }
        catch { flash('Clipboard unavailable. Download Showdown TXT instead.', true) }
      } else download(action === 'csv' ? 'crown-team.csv' : 'crown-team.txt', action === 'csv' ? csv : text, action === 'csv' ? 'text/csv' : 'text/plain')
      break
    }
    case 'logout':
      try {
        state = await api('logout', {})
        course?.stop()
        running = false
        courseError = false
        token = null
        cart = {}
        sessionStorage.removeItem(sessionKey)
        render()
      } catch (error) { flash(error.message, true) }
      break
    default: await perform(action, { id })
  }
})

try {
  ;[state, config] = await Promise.all([api('state'), api('config')])
  render()
} catch (error) {
  app.innerHTML = `<p class="panel">${esc(error.message)}. Reload to reconnect.</p>`
}
let refreshing=false
async function refreshState() {
  if (busy || refreshing || document.hidden || app.contains(document.activeElement) && document.activeElement.matches('input,select,textarea')) return
  refreshing=true
  try {
    const next = await api('state')
    if(running && next.role===station && next.version>=state.version) {
      receiveWorld(next)
      course?.update(next)
    } else if (next.version !== state?.version || next.role !== state?.role || station==='admin' && JSON.stringify(next.stationMonitoring)!==JSON.stringify(state?.stationMonitoring)) {
      if(token && next.role!==station) {
        course?.stop()
        running=false
        token=null
        sessionStorage.removeItem(sessionKey)
        flash('Session ended. Enter your group credentials to continue.')
      }
      state=next
      render()
    }
  } catch { /* Transient connection failure. The next refresh retries. */ }
  finally {refreshing=false}
}
let live
function updateLiveConnection() {
  if(document.hidden) {live?.close();live=undefined;return}
  if(!live && typeof EventSource==='function') {
    live=new EventSource('/api/updates')
    live.addEventListener('revision',refreshState)
  }
  void refreshState()
}
document.addEventListener('visibilitychange',updateLiveConnection)
window.addEventListener('pagehide',()=>{live?.close();live=undefined})
window.addEventListener('pageshow',updateLiveConnection)
updateLiveConnection()
setInterval(refreshState,1750)
if(station==='leaderboard')setInterval(updateCountdown,15000)

if(station==='trainer' && 'serviceWorker' in navigator) navigator.serviceWorker.register('/trainer-worker.js',{scope:'/trainer'}).catch(()=>{})
