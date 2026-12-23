/* m_seating.js — vehicles, seat layouts and seat allocation for travel legs */
'use strict';
(function (A) {
  const U = A.U, St = A.Store, UI = A.UI, L = A.L, esc = U.esc;

  L.TRAVEL_TYPES = ['Hired coach / bus', 'Coaster', 'Minibus (Hiace)', 'Private cars', 'Public bus', 'Train', 'Flight', 'Ferry / boat', 'Walking', 'Other'];
  L.VEHICLES = [
    ['coaster', 'Coaster (30 seats)', { front: 1, rows: 6, left: 2, right: 2, back: 5 }],
    ['bus57', 'Large bus 2+2 (57 seats)', { front: 1, rows: 13, left: 2, right: 2, back: 4 }],
    ['bus65', 'Large bus 3+2 (65 seats)', { front: 1, rows: 12, left: 3, right: 2, back: 4 }],
    ['hiace', 'Minibus / Hiace (14 seats)', { front: 2, rows: 4, left: 1, right: 2, back: 0 }],
    ['noah', 'Noah / 7-seater', { front: 1, rows: 2, left: 1, right: 2, back: 0 }],
    ['car', 'Saloon car (4 seats)', { front: 1, rows: 0, left: 0, right: 0, back: 3 }],
    ['train', 'Train coach 2+2 (64 seats)', { front: 0, rows: 16, left: 2, right: 2, back: 0 }],
    ['custom', 'Custom layout', { front: 1, rows: 8, left: 2, right: 2, back: 4 }],
  ];
  L.vehicleTpl = (k) => (L.VEHICLES.find(v => v[0] === k) || L.VEHICLES[0]);

  /** Seat layout: rows of cells {t:'seat',id,no} | {t:'aisle'} | {t:'driver'} | {t:'gap'}. Driver sits on the right (East Africa). */
  /* ---------- custom designs: free grid with seats, doors, toilet, driver, steps, luggage ----------
     v.design = rows of codes joined by '|': 'S<id>' seat · 'D' door · 'W' toilet · 'R' driver · 'T' steps · 'L' luggage · 'x' empty.
     (Strings, because the database can't store a list inside a list.) Seats keep their id when moved, so the passenger moves with them. */
  L.CELL = { D: ['door', 'Door', '🚪'], W: ['wc', 'Toilet', '🚻'], R: ['driver', 'Driver', ''], T: ['steps', 'Steps', '⇵'], L: ['lug', 'Luggage', '🧳'] };
  const parseDesign = (v) => (v.design || []).map(r => String(r).split('|'));
  const designLayout = (v) => {
    const rowsC = parseDesign(v); const cols = Math.max(1, ...rowsC.map(r => r.length)); const seats = []; let n = 0;
    const grid = rowsC.map(r => Array.from({ length: cols }, (_, c) => {
      const code = r[c] || 'x';
      if (code[0] === 'S') { n++; const id = code.slice(1); seats.push(id); return { t: 'seat', id, no: String(n) }; }
      const k = L.CELL[code]; return k ? { t: k[0], label: k[1], icon: k[2] } : { t: 'gap' };
    }));
    return { grid, cols, seats, capacity: seats.length };
  };
  L.DESIGNS = [
    ['d_bus2door', 'Bus · 2 doors + toilet (2+2, 32 seats)', ['D|x|x|x|R', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S', 'W|W|x|S|S', 'D|x|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S']],
    ['d_coach', 'Coach · front door + rear toilet (2+2, 49 seats)', ['D|x|x|x|R', ...Array(11).fill('S|S|x|S|S'), 'W|W|x|S|S', 'S|S|S|S|S']],
    ['d_coaster', 'Coaster · door beside driver (30 seats)', ['S|x|x|D|R', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|x|S|S', 'S|S|S|S|S']],
  ];
  /** a fresh vehicle from a design preset: every 'S' gets its own seat id */
  L.designVehicle = (key, i) => { const d = L.DESIGNS.find(x => x[0] === key) || L.DESIGNS[0]; return { id: U.uid('vh_'), type: 'designed', label: 'Vehicle ' + (i || 1), plate: '', driver: '', seats: {}, design: d[2].map(r => r.split('|').map(c => c === 'S' ? 'S' + U.uid('s').slice(-7) : c).join('|')) }; };
  /** turn any vehicle into an editable design, keeping its seat ids (so nobody loses their seat) */
  L.toDesign = (v) => { if (v.design) return v; const lay = L.seatLayout(v); v.design = lay.grid.map(r => r.map(c => c.t === 'seat' ? 'S' + c.id : c.t === 'driver' ? 'R' : 'x').join('|')); v.type = 'designed'; return v; };

  /** the number people see for a seat id (designed vehicles number their seats in order) */
  L.seatNo = (v, id) => { const c = L.seatLayout(v).grid.flat().find(x => x.t === 'seat' && x.id === id); return c ? c.no : id; };
  L.vehicleKind = (v) => v.design ? `Own design (${L.seatLayout(v).capacity} seats)` : L.vehicleTpl(v.type)[1];
  L.seatLayout = (v) => {
    if (v && v.design && v.design.length) return designLayout(v);
    const left = +v.left || 0, right = +v.right || 0, rows = +v.rows || 0, front = +v.front || 0, back = +v.back || 0;
    const body = left + right > 0;
    const cols = body ? left + 1 + right : Math.max(back, front + 1, 3);
    const aisle = body ? left : -1;
    const grid = []; let n = 0; const seats = [];
    // front row: passenger seats from the left, driver at the far right
    const fr = Array.from({ length: cols }, () => ({ t: 'gap' }));
    fr[cols - 1] = { t: 'driver' };
    let placed = 0; for (let c = 0; c < cols - 1 && placed < front; c++) { if (c === aisle) continue; const id = 'F' + (placed + 1); fr[c] = { t: 'seat', id, no: id }; seats.push(id); placed++; }
    grid.push(fr);
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) { if (c === aisle) row.push({ t: 'aisle' }); else { n++; row.push({ t: 'seat', id: String(n), no: String(n) }); seats.push(String(n)); } }
      grid.push(row);
    }
    if (back > 0) {
      const row = Array.from({ length: cols }, () => ({ t: 'gap' }));
      const startC = Math.max(0, Math.floor((cols - back) / 2));
      for (let k = 0; k < Math.min(back, cols); k++) { n++; row[startC + k] = { t: 'seat', id: String(n), no: String(n) }; seats.push(String(n)); }
      grid.push(row);
    }
    return { grid, cols, seats, capacity: seats.length };
  };
  L.newVehicle = (k, i) => { const t = L.vehicleTpl(k); return Object.assign({ id: U.uid('vh_'), type: t[0], label: 'Vehicle ' + (i || 1), plate: '', driver: '', seats: {} }, t[2]); };
  L.legSeatStats = (leg) => {
    const vs = leg.vehicles || []; let cap = 0, used = 0;
    vs.forEach(v => { const lay = L.seatLayout(v); cap += lay.capacity; used += lay.seats.filter(s => v.seats && v.seats[s]).length; });
    const seated = new Set(); vs.forEach(v => Object.values(v.seats || {}).forEach(m => m && seated.add(m)));
    const unseated = (leg.travelers || []).filter(m => !seated.has(m));
    return { cap, used, vehicles: vs.length, unseated, seated };
  };
  let curGuests = [];   // guests of the leg open in the editor (may include unsaved ones)
  const guest = (id) => curGuests.find(g => g.id === id) || L.guestOf(id);
  const memName = (id) => L.isGuest(id) ? ((guest(id) || {}).name || 'Guest') : ((St.get('members', id) || {}).name || '(removed member)');
  const memSec = (id) => L.isGuest(id) ? 'Guest' : (((St.get('members', id) || {}).sections || [])[0] || '');
  const short = (nm) => { const p = String(nm).replace(/\(.*?\)/g, '').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0]; };

  /* ---------- share seats with the choir app ----------
     Each saved travel leg is copied into choir/data → travelSeats.<legId>, keyed by the member's id in the choir app,
     so a member sees their own seat on the app's Home screen and gets a notification when it is set or changed. */
  A.publishTravel = async (legId) => {
    const CL = window.ChoirLink; const fs = CL && CL.fs; if (!fs || St.mode === 'local') return;
    const FV = window.firebase && firebase.firestore && firebase.firestore.FieldValue;
    const leg = St.get('travel', legId);
    try {
      if (!leg) { if (FV) await fs.doc('choir/data').update({ ['travelSeats.' + legId]: FV.delete() }); return; }
      const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const appMembers = CL.members || [];
      const choirIdOf = (pid) => { const m = St.get('members', pid); if (!m) return null; if (m.choirId) return m.choirId; const a = appMembers.find(x => x && norm(x.name) === norm(m.name)); return a ? a.id : null; };
      const seats = {}, onboard = [];
      (leg.vehicles || []).forEach((v, i) => { const lay = L.seatLayout(v); Object.entries(v.seats || {}).forEach(([sid, pid]) => {
        const cid = pid && !L.isGuest(pid) ? choirIdOf(pid) : null; if (!cid) return;
        const c = lay.grid.flat().find(x => x.t === 'seat' && x.id === sid);
        seats[cid] = { v: v.label || 'Vehicle ' + (i + 1), vid: v.id || String(i), no: c ? c.no : sid, sid, plate: v.plate || '', driver: v.driver || '' };
      }); });
      (leg.travelers || []).forEach(pid => { if (L.isGuest(pid)) return; const cid = choirIdOf(pid); if (cid && !seats[cid]) onboard.push(cid); });
      const ev = St.get('events', leg.eventId) || {};
      const payload = { id: leg.id, event: ev.title || '', dir: leg.dir || 'outbound', from: leg.from || '', to: leg.to || '', date: leg.departDate || '', time: leg.departTime || '',
        arriveDate: leg.arriveDate || '', arriveTime: leg.arriveTime || '', mode: leg.mode || '', seats, onboard, updatedAt: Date.now() };
      await fs.doc('choir/data').update({ ['travelSeats.' + legId]: payload });
    } catch (e) { console.warn('publishTravel', e); UI.toast('Saved here, but the members\' app could not be updated: ' + St.errMsg(e), true); }
  };

  // ---------- editor ----------
  A.Seating = {
    open(legId) {
      const leg0 = St.get('travel', legId); if (!leg0) return;
      const can = A.Auth.can('travel');
      const draft = JSON.parse(JSON.stringify({ vehicles: leg0.vehicles || [], travelers: leg0.travelers || [], guests: leg0.guests || [] }));
      curGuests = draft.guests;
      let vi = 0, sel = null, dirty = false, q = '';
      let design = false, tool = 'S', moveFrom = null;   // layout designer state
      const ev = St.get('events', leg0.eventId) || {};
      const body = document.createElement('div');
      const m = UI.modal({ title: `Seating plan · ${leg0.dir === 'return' ? 'Return' : leg0.dir === 'other' ? 'Other leg' : 'Outbound'} ${leg0.from || '?'} → ${leg0.to || '?'}`, wide: true, body, buttons: [
        { label: 'Close', onClick: async () => { if (dirty && !(await UI.confirm('You have unsaved seat changes. Close without saving?', { ok: 'Close without saving', danger: true }))) return false; } },
        { label: 'Seating plan PDF', onClick: async () => { if (dirty) { UI.toast('Save your changes first so the PDF matches.', true); return false; } A.state.pdf = { type: 'seating', legId, eventId: leg0.eventId, period: { kind: 'year', year: +((leg0.departDate || ev.startDate || '2027').slice(0, 4)) }, cover: false }; setTimeout(() => A.go('pdf'), 30); } },
        ...(can ? [{ label: 'Save seating', cls: 'pri', close: false, onClick: async () => { await St.patch('travel', legId, { vehicles: draft.vehicles, travelers: draft.travelers, guests: draft.guests.filter(g => draft.travelers.includes(g.id)) }, { summary: 'Seating ' + (leg0.from || '') + '→' + (leg0.to || '') }); A.publishTravel(legId); dirty = false; UI.toast('Seating saved'); paint(); return false; } }] : []),
      ] });
      const change = () => { dirty = true; paint(); };
      const seatedWhere = (mid) => { for (let i = 0; i < draft.vehicles.length; i++) { const v = draft.vehicles[i]; for (const [s, x] of Object.entries(v.seats || {})) if (x === mid) return { vi: i, seat: s }; } return null; };
      const place = (mid, vIdx, seat) => {
        const v = draft.vehicles[vIdx]; v.seats = v.seats || {};
        const prev = seatedWhere(mid); const occupant = v.seats[seat];
        if (prev) delete draft.vehicles[prev.vi].seats[prev.seat];
        if (occupant && occupant !== mid && prev) draft.vehicles[prev.vi].seats[prev.seat] = occupant; // swap
        v.seats[seat] = mid;
        if (!draft.travelers.includes(mid)) draft.travelers.push(mid);
      };
      /* seat map cells; neighbouring doors / toilets / luggage in a row are drawn as one wide block */
      function mapCells(v, lay) {
        return lay.grid.map((row, r) => { let out = ''; for (let c = 0; c < row.length; c++) {
          const x = row[c], pos = `data-r="${r}" data-c="${c}"`;
          if (design) {
            const mv = moveFrom && moveFrom.r === r && moveFrom.c === c ? ' mv' : '';
            if (x.t === 'seat') { const mid = (v.seats || {})[x.id]; out += `<button class="seat dz${mid ? ' on' : ''}${mv}" ${pos} style="${mid ? '--c:' + esc(L.sectionColor(memSec(mid))) : ''}"><b>${x.no}</b><span>${mid ? esc(short(memName(mid))) : 'seat'}</span></button>`; }
            else if (x.t === 'driver') out += `<button class="sdrv dz${mv}" ${pos}>Driver</button>`;
            else if (x.t === 'gap') out += `<button class="sg dz empty${mv}" ${pos}>+</button>`;
            else out += `<button class="sfx dz fx-${x.t}${mv}" ${pos}><i>${x.icon}</i>${x.label}</button>`;
            continue;
          }
          if (x.t === 'aisle' || x.t === 'gap') { out += '<div class="sg"></div>'; continue; }
          if (x.t === 'driver') { out += `<div class="sdrv">Driver${v.driver ? '<br><span>' + esc(short(v.driver)) + '</span>' : ''}</div>`; continue; }
          if (x.t !== 'seat') { let k = 1; while (c + k < row.length && row[c + k].t === x.t) k++; out += `<div class="sfx fx-${x.t}" style="grid-column:span ${k}"><i>${x.icon}</i>${x.label}</div>`; c += k - 1; continue; }
          const mid = (v.seats || {})[x.id]; const col = mid ? L.sectionColor(memSec(mid)) : '';
          const isSel = sel && sel.seat === x.id && sel.vi === vi;
          out += `<button class="seat ${mid ? 'on' : ''} ${isSel ? 'sel' : ''}" data-seat="${x.id}" style="${mid ? '--c:' + esc(col) : ''}" title="Seat ${x.no}${mid ? ': ' + esc(memName(mid)) + (memSec(mid) ? ' (' + esc(memSec(mid)) + ')' : '') : ' (free)'}"><b>${x.no}</b><span>${mid ? esc(short(memName(mid))) : 'free'}</span></button>`;
        } return out; }).join('');
      }
      const TOOLS = [['S', '💺', 'Seat'], ['D', '🚪', 'Door'], ['W', '🚻', 'Toilet'], ['R', '🛞', 'Driver'], ['T', '⇵', 'Steps'], ['L', '🧳', 'Luggage'], ['x', '⌫', 'Empty'], ['move', '✥', 'Move']];
      function designBar() {
        return `<div class="dbar"><div class="dtools">${TOOLS.map(([k, ic, lb]) => `<button class="dtool ${tool === k ? 'on' : ''}" data-tool="${k}"><i>${ic}</i>${lb}</button>`).join('')}</div>
          <div class="dhint small muted">${tool === 'move' ? (moveFrom ? 'Now tap where it should go (swaps with what is there).' : 'Tap a seat, door or toilet to pick it up.') : 'Tap squares to place: ' + TOOLS.find(t => t[0] === tool)[2].toLowerCase() + '. Seats keep their passenger when moved.'}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" data-dg="row+">+ Row</button><button class="btn sm" data-dg="row-">− Last row</button><button class="btn sm" data-dg="col+">+ Column</button><button class="btn sm" data-dg="col-">− Last column</button><span class="spacer"></span><button class="btn sm pri" id="dDone">Done designing</button></div></div>`;
      }
      const getRows = (v) => parseDesign(v);
      const setRows = (v, rows) => { const cols = Math.max(1, ...rows.map(r => r.length)); v.design = rows.map(r => Array.from({ length: cols }, (_, c) => r[c] || 'x').join('|')); };
      const seatIdOf = (code) => code && code[0] === 'S' ? code.slice(1) : null;
      function designClick(v, r, c) {
        const rows = getRows(v); const cur = (rows[r] || [])[c] || 'x';
        if (tool === 'move') {
          if (!moveFrom) { if (cur !== 'x') moveFrom = { r, c }; paint(); return; }
          const a = rows[moveFrom.r][moveFrom.c]; rows[moveFrom.r][moveFrom.c] = cur; rows[r][c] = a; moveFrom = null; setRows(v, rows); change(); return;
        }
        if (tool === 'S') { if (cur[0] === 'S') return; rows[r][c] = 'S' + U.uid('s').slice(-7); }
        else { if (cur === tool) return; rows[r][c] = tool; }
        const lostId = seatIdOf(cur);
        if (lostId && v.seats && v.seats[lostId]) { delete v.seats[lostId]; UI.toast('That seat was removed; its traveller is back in the list.'); }
        setRows(v, rows); change();
      }
      function designGrid(v, op) {
        let rows = getRows(v); const cols = Math.max(1, ...rows.map(r => r.length));
        const drop = (codes) => codes.forEach(code => { const id = seatIdOf(code); if (id && v.seats && v.seats[id]) delete v.seats[id]; });
        if (op === 'row+') rows.push(Array(cols).fill('x'));
        if (op === 'row-' && rows.length > 1) drop(rows.pop());
        if (op === 'col+' && cols < 10) rows = rows.map(r => r.concat('x'));
        if (op === 'col-' && cols > 1) rows = rows.map(r => { drop(r.slice(cols - 1)); return r.slice(0, cols - 1); });
        setRows(v, rows); change();
      }
      function paint() {
        const v = draft.vehicles[vi];
        const stats = L.legSeatStats(draft);
        const lay = v ? L.seatLayout(v) : null;
        const pool = draft.travelers.filter(id => !stats.seated.has(id)).filter(id => !q || memName(id).toLowerCase().includes(q.toLowerCase())).sort(U.by(id => memSec(id) + memName(id)));
        const secs = U.uniq(draft.travelers.map(memSec));
        body.innerHTML = `<div class="row" style="margin-bottom:10px;gap:14px"><span class="small muted">${esc(ev.title || '')} · ${U.fmtD(leg0.departDate)} ${esc(leg0.departTime || '')} · ${esc(leg0.mode || 'travel type not set')}</span><span class="spacer"></span>
            <span class="pill ${stats.unseated.length ? 'warn' : 'ok'}">${stats.used}/${stats.cap} seats filled</span>${stats.unseated.length ? `<span class="pill warn">${stats.unseated.length} traveller(s) without a seat</span>` : ''}${draft.travelers.length > stats.cap && stats.cap ? `<span class="pill bad">${draft.travelers.length - stats.cap} more travellers than seats</span>` : ''}</div>
          <div class="row" style="margin-bottom:12px">${draft.vehicles.map((x, i) => { const ly = L.seatLayout(x); const u = ly.seats.filter(s => x.seats && x.seats[s]).length; return `<button class="btn sm ${i === vi ? 'pri' : ''}" data-vi="${i}">${esc(x.label || 'Vehicle')} · ${u}/${ly.capacity}</button>`; }).join('')}
            ${can ? `<select id="seAddT" style="width:auto"><option value="">+ Add vehicle…</option>${L.VEHICLES.filter(t => t[0] !== 'custom').map(t => `<option value="${t[0]}">${esc(t[1])}</option>`).join('')}<optgroup label="With doors / toilet (editable)">${L.DESIGNS.map(t => `<option value="${t[0]}">${esc(t[1])}</option>`).join('')}<option value="d_blank">Blank – design from scratch</option></optgroup></select>` : ''}</div>
          ${!v ? `<div class="empty">No vehicles yet. Add the bus, coaster or cars for this leg, then allocate seats.</div>` : `
          <div class="grid" style="grid-template-columns:minmax(0,auto) minmax(260px,1fr);align-items:start" id="seGrid">
            <div class="card" style="padding:14px;overflow-x:auto"><div class="small muted" style="text-align:center;font-weight:800;letter-spacing:.1em">▲ FRONT</div>
              ${design ? designBar() : ''}
              <div class="seatmap ${design ? 'designing' : ''}" style="--cols:${lay.cols}">${mapCells(v, lay)}</div>
              <div class="legend" style="margin:10px 0 0;justify-content:center">${secs.filter(Boolean).map(s => `<span style="--k:${esc(L.sectionColor(s))}"><i></i>${esc(s)}</span>`).join('')}</div></div>
            <div style="min-width:0">
              ${sel ? `<div class="banner info">${sel.seat ? `Seat <b>${esc(L.seatNo(draft.vehicles[sel.vi], sel.seat))}</b>: ${esc(memName(sel.mid))}. Tap another seat to move or swap.` : `<b>${esc(memName(sel.mid))}</b> selected. Tap a seat.`} <button class="btn sm" id="seCancel">Cancel</button>${sel.seat && can ? ' <button class="btn sm danger" id="seUnseat">Remove from seat</button>' : ''}</div>` : `<p class="small muted" style="margin-top:0">${can ? 'Tap a traveller, then tap a seat. Or drag a name onto a seat. Tap a filled seat to move or swap someone.' : 'View only.'}</p>`}
              <div class="row" style="margin-bottom:8px">${can ? `<button class="btn sm ${design ? 'pri' : ''}" id="vDesign" ${design ? 'disabled' : ''}>✏️ Design layout (doors, toilet, move seats)</button>` : ''}</div>
              <div class="row" style="margin-bottom:8px">${can ? `<button class="btn sm" id="seAuto">Auto-assign by section</button><button class="btn sm" id="seClear">Clear this vehicle</button>${St.all('travel').some(t => t.id !== legId && (t.vehicles || []).length) ? '<button class="btn sm" id="seCopy">Copy from another leg</button>' : ''}` : ''}</div>
              <h3 style="margin:8px 0 6px">Travellers without a seat (${stats.unseated.length})</h3>
              <input type="search" id="seQ" placeholder="Find traveller" value="${esc(q)}" style="margin-bottom:6px">
              <div class="pool">${pool.map(id => `<button class="pchip ${sel && sel.mid === id && !sel.seat ? 'sel' : ''}" draggable="${can}" data-mid="${id}" style="--c:${esc(L.sectionColor(memSec(id)))}">${esc(memName(id))}<span>${esc(memSec(id))}</span></button>`).join('') || `<span class="small muted">${draft.travelers.length ? 'Everyone has a seat.' : 'No travellers on this leg yet.'}</span>`}</div>
              ${can ? `<div class="row" style="margin-top:8px"><select id="seAddM" style="flex:1;min-width:160px"><option value="">+ Add traveller…</option>${UI.opt.members().filter(([id]) => !draft.travelers.includes(id)).map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('')}</select><button class="btn sm" id="seAll">Add all active members</button></div>
              <div class="row" style="margin-top:6px"><input type="text" id="seGuest" placeholder="+ Add someone not in the system (name)" style="flex:1;min-width:160px"><button class="btn sm" id="seGuestAdd">Add guest</button></div>` : ''}
              ${can ? `<details style="margin-top:14px"><summary class="small" style="cursor:pointer;font-weight:700">Vehicle details & layout</summary><div class="form" style="margin-top:10px">
                <label class="f"><span>Name</span><input type="text" id="vLabel" value="${esc(v.label || '')}"></label>
                <label class="f"><span>Vehicle type</span><select id="vType">${v.design ? '<option value="designed" selected>Your own design (doors, toilet…)</option>' : ''}${L.VEHICLES.map(t => `<option value="${t[0]}" ${v.type === t[0] ? 'selected' : ''}>${esc(t[1])}</option>`).join('')}</select></label>
                <label class="f"><span>Plate number</span><input type="text" id="vPlate" value="${esc(v.plate || '')}"></label>
                <label class="f"><span>Driver name & phone</span><input type="text" id="vDriver" value="${esc(v.driver || '')}"></label>
                ${v.design ? '' : `<label class="f"><span>Seats beside driver</span><input type="number" min="0" max="4" id="vFront" value="${v.front}"></label>
                <label class="f"><span>Rows</span><input type="number" min="0" max="30" id="vRows" value="${v.rows}"></label>
                <label class="f"><span>Seats left of aisle</span><input type="number" min="0" max="4" id="vLeft" value="${v.left}"></label>
                <label class="f"><span>Seats right of aisle</span><input type="number" min="0" max="4" id="vRight" value="${v.right}"></label>
                <label class="f"><span>Back-row seats</span><input type="number" min="0" max="8" id="vBack" value="${v.back}"></label>`}</div>
                <div class="row" style="margin-top:8px"><button class="btn sm" id="vApply">${v.design ? 'Save name & details' : 'Apply layout'}</button><button class="btn sm danger" id="vDel">Remove vehicle</button></div></details>` : ''}
            </div></div>`}`;
        if (window.matchMedia('(max-width: 760px)').matches) { const g = body.querySelector('#seGrid'); if (g) g.style.gridTemplateColumns = '1fr'; }
        const on = (id, ev2, fn) => { const el = body.querySelector(id); if (el) el[ev2] = fn; };
        body.querySelectorAll('[data-vi]').forEach(b => b.onclick = () => { vi = +b.dataset.vi; sel = null; design = false; moveFrom = null; paint(); });
        on('#seAddT', 'onchange', (e) => { const k = e.target.value; if (!k) return; const n = draft.vehicles.length + 1;
          const nv = k === 'd_blank' ? { id: U.uid('vh_'), type: 'designed', label: 'Vehicle ' + n, plate: '', driver: '', seats: {}, design: ['x|x|x|x|R', 'x|x|x|x|x', 'x|x|x|x|x', 'x|x|x|x|x'] } : k.startsWith('d_') ? L.designVehicle(k, n) : L.newVehicle(k, n);
          draft.vehicles.push(nv); vi = draft.vehicles.length - 1; if (nv.type === 'designed') { design = true; tool = 'S'; } change(); });
        on('#seCancel', 'onclick', () => { sel = null; paint(); });
        on('#seUnseat', 'onclick', () => { delete draft.vehicles[sel.vi].seats[sel.seat]; sel = null; change(); });
        on('#seQ', 'oninput', U.debounce((e) => { q = e.target.value; paint(); const i = body.querySelector('#seQ'); i.focus(); i.setSelectionRange(q.length, q.length); }, 200));
        on('#seAddM', 'onchange', (e) => { if (e.target.value) { draft.travelers.push(e.target.value); change(); } });
        const addGuest = () => { const i = body.querySelector('#seGuest'); const nm = (i && i.value || '').trim().replace(/\s+/g, ' '); if (!nm) { if (i) i.focus(); return; } const g = { id: U.uid('gst_'), name: nm }; draft.guests.push(g); draft.travelers.push(g.id); change(); };
        on('#seGuestAdd', 'onclick', addGuest);
        on('#seGuest', 'onkeydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addGuest(); } });
        on('#seAll', 'onclick', () => { draft.travelers = U.uniq([...draft.travelers, ...UI.opt.members().map(x => x[0])]); change(); });
        on('#seClear', 'onclick', () => { v.seats = {}; sel = null; change(); });
        on('#seAuto', 'onclick', () => {
          // keep current seats; fill free seats vehicle by vehicle, grouping travellers by section then name
          const st = L.legSeatStats(draft); const queue = st.unseated.slice().sort(U.by(id => memSec(id) + memName(id)));
          draft.vehicles.forEach(x => { x.seats = x.seats || {}; L.seatLayout(x).seats.filter(s => !s.startsWith('F')).concat(L.seatLayout(x).seats.filter(s => s.startsWith('F'))).forEach(s => { if (!x.seats[s] && queue.length) x.seats[s] = queue.shift(); }); });
          change(); UI.toast(queue.length ? `${queue.length} traveller(s) still need a seat. Add another vehicle.` : 'Everyone has a seat');
        });
        on('#seCopy', 'onclick', () => {
          const others = St.all('travel').filter(t => t.id !== legId && (t.vehicles || []).length);
          UI.modal({ title: 'Copy seating from another leg', body: `<select id="cpL">${others.map(t => `<option value="${t.id}">${esc((St.get('events', t.eventId) || {}).title || '')} · ${t.dir} ${esc(t.from || '')} → ${esc(t.to || '')} (${U.fmtDs(t.departDate)})</option>`).join('')}</select><p class="small muted">Replaces the vehicles and seats on this leg.</p>`, buttons: [{ label: 'Cancel' }, { label: 'Copy', cls: 'pri', onClick: ({ body: b2 }) => { const src = St.get('travel', b2.querySelector('#cpL').value); draft.vehicles = JSON.parse(JSON.stringify(src.vehicles || [])).map(x => Object.assign(x, { id: U.uid('vh_') })); draft.travelers = U.uniq([...draft.travelers, ...(src.travelers || [])]); vi = 0; change(); } }] });
        });
        on('#vApply', 'onclick', () => {
          const g = (id) => { const el = body.querySelector(id); return el ? el.value : ''; };
          if (v.design && g('#vType') === 'designed') { Object.assign(v, { label: g('#vLabel'), plate: g('#vPlate'), driver: g('#vDriver') }); change(); return; }
          const nv = { label: g('#vLabel'), type: g('#vType'), plate: g('#vPlate'), driver: g('#vDriver'), front: +g('#vFront') || 0, rows: +g('#vRows') || 0, left: +g('#vLeft') || 0, right: +g('#vRight') || 0, back: +g('#vBack') || 0 };
          if (v.design) { const t = L.vehicleTpl(nv.type)[2]; Object.assign(nv, t); delete v.design; }
          const keep = new Set(L.seatLayout(nv).seats); const lost = Object.keys(v.seats || {}).filter(s => !keep.has(s));
          lost.forEach(s => delete v.seats[s]); Object.assign(v, nv); change();
          if (lost.length) UI.toast(`${lost.length} seat(s) no longer exist, so those travellers are back in the list.`);
        });
        on('#vType', 'onchange', (e) => { if (e.target.value === 'designed') return; const t = L.vehicleTpl(e.target.value)[2]; ['Front', 'Rows', 'Left', 'Right', 'Back'].forEach(k => { const el = body.querySelector('#v' + k); if (el) el.value = t[k.toLowerCase()]; }); });
        on('#vDesign', 'onclick', () => { L.toDesign(v); design = true; tool = 'S'; moveFrom = null; sel = null; change(); });
        on('#dDone', 'onclick', () => { design = false; moveFrom = null; paint(); });
        body.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { tool = b.dataset.tool; moveFrom = null; paint(); });
        body.querySelectorAll('[data-dg]').forEach(b => b.onclick = () => designGrid(v, b.dataset.dg));
        if (design && v) body.querySelectorAll('.dz').forEach(b => b.onclick = () => designClick(v, +b.dataset.r, +b.dataset.c));
        on('#vDel', 'onclick', async () => { if (!(await UI.confirm('Remove this vehicle? Its travellers go back to the unseated list.', { ok: 'Remove', danger: true }))) return; draft.vehicles.splice(vi, 1); vi = 0; sel = null; change(); });
        if (!can) return;
        body.querySelectorAll('.pchip').forEach(c => { c.onclick = () => { sel = sel && sel.mid === c.dataset.mid ? null : { mid: c.dataset.mid }; paint(); }; c.ondragstart = (e) => e.dataTransfer.setData('text/plain', 'm:' + c.dataset.mid); });
        body.querySelectorAll('.seat[data-seat]').forEach(s => {
          const seat = s.dataset.seat;
          s.onclick = () => {
            const occ = (v.seats || {})[seat];
            if (sel) { if (sel.seat === seat && sel.vi === vi) { sel = null; paint(); return; } place(sel.mid, vi, seat); sel = null; change(); }
            else if (occ) { sel = { mid: occ, seat, vi }; paint(); }
          };
          s.draggable = !!(v.seats || {})[seat]; s.ondragstart = (e) => e.dataTransfer.setData('text/plain', 'm:' + v.seats[seat]);
          s.ondragover = (e) => { e.preventDefault(); s.classList.add('drop'); }; s.ondragleave = () => s.classList.remove('drop');
          s.ondrop = (e) => { e.preventDefault(); const d = e.dataTransfer.getData('text/plain'); if (d.startsWith('m:')) { place(d.slice(2), vi, seat); sel = null; change(); } };
        });
      }
      if (!draft.vehicles.length && can) { const k = /coaster/i.test(leg0.mode || '') ? 'coaster' : /hiace|minibus/i.test(leg0.mode || '') ? 'hiace' : /car/i.test(leg0.mode || '') ? 'car' : /train/i.test(leg0.mode || '') ? 'train' : 'bus57'; if (/bus|coach|coaster|minibus|hiace|car|train/i.test(leg0.mode || '')) draft.vehicles.push(L.newVehicle(k, 1)); }
      paint();
      return m;
    },
  };
})(window.App);
