// Sample data for the preview (?demo). Lives in memory only.
const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function demoStore() {
  const J = { email: 'jeremy@example.com', name: 'Jeremy' }, B = { email: 'justin@example.com', name: 'Justin' };
  const rows = [
    ['Harbor Street Cafe', 'Terminal offline', 9, 'Processor A', 'sent', 'Maria Lopez', J, 'Reader drops the connection after every sale.'],
    ['Pine & Main Hardware', 'Batch not settling', 4, 'Processor B', 'sent', 'Tom Reed', B, 'Batches from the weekend are still pending.'],
    ['Cedar Vision Clinic', 'New user login', 0, '', 'new', 'Alicia Grant', J, 'Needs a login for the new front desk hire.'],
    ['Bluebird Bakery', 'Printer problem', 3, '', 'new', 'Sam Ortiz', B, 'Receipts print blank.'],
    ['Lakeside Auto Repair', 'Statement question', 5, 'Processor A', 'completed', 'Dana Wells', J, '', 1, 'Resolved', 'Explained the monthly fee line.'],
    ['Harbor Street Cafe', 'Menu or item change', 6, 'Processor A', 'completed', 'Maria Lopez', B, '', 2, 'Resolved', 'Added the winter menu.'],
    ['Oak Ridge Dental', 'Chargeback', 12, 'Processor B', 'completed', 'Priya Shah', J, '', 4, 'Resolved', 'Sent the signed receipt to the processor.'],
    ['Harbor Street Cafe', 'Terminal offline', 48, 'Processor A', 'closed', 'Maria Lopez', J, '', 44, 'Resolved', 'Replaced the network cable.'],
    ['Bluebird Bakery', 'Equipment replacement', 35, 'Processor B', 'closed', 'Sam Ortiz', B, '', 27, 'Resolved', 'New terminal delivered and tested.'],
    ['Pine & Main Hardware', 'Statement question', 22, 'Processor B', 'closed', 'Tom Reed', J, '', 20, 'Not resolved', 'Merchant decided to wait until the new year.']
  ];
  const owners = { 'Harbor Street Cafe': 'Elena Lopez', 'Pine & Main Hardware': 'Walt Reed', 'Bluebird Bakery': 'Nina Ortiz' };
  let list = rows.map((r, i) => {
    const at = day(r[2]).getTime();
    const log = [{ at, by: r[6].name, text: 'Added the ticket' }];
    if (r[4] !== 'new') log.push({ at: day(Math.max(r[2] - 1, 0)).getTime(), by: r[6].name, text: 'Moved to Sent in' });
    if (r[8] != null) log.push({ at: day(r[8]).getTime(), by: r[6].name, text: 'Moved to Completed' });
    return {
      id: 'demo' + i, business: r[0], supportType: r[1], reachedOn: ymd(day(r[2])), processor: r[3], status: r[4], owner: owners[r[0]] || '', contact: r[5], notes: r[7],
      completedOn: r[8] != null ? ymd(day(r[8])) : '', result: r[9] || '', outcome: r[10] || '',
      closedOn: r[4] === 'closed' ? ymd(day(r[8] - 2)) : '', createdAt: at, createdByEmail: r[6].email, createdByName: r[6].name, log
    };
  });
  list.forEach(t => { t.seen = { u_jeremy_example_com: t.log.length }; });
  list[1].log.push({ at: Date.now() - 6e5, by: B.name, email: B.email, text: 'Processor says the batch will clear tonight' });
  list[9].log.push({ at: Date.now() - 36e5, by: B.name, email: B.email, text: 'Merchant called back and is happy to talk in January' });
  let settings = {}, onT, onS, n = 0;
  const push = async () => { onT(structuredClone(list)); };
  return {
    demo: true,
    onUser: cb => cb(J), signIn: async () => {}, signOut: async () => {},
    watch(t, s) { onT = t; onS = s; s(settings); push(); return () => {}; },
    create: t => { list.push({ ...t, id: 'added' + n++ }); return push(); },
    update: (id, patch, entry) => { const t = list.find(x => x.id === id); Object.assign(t, patch); t.log.push(entry); return push(); },
    markSeen: (id, key, n) => { (list.find(x => x.id === id).seen ??= {})[key] = n; return push(); },
    remove: id => { list = list.filter(x => x.id !== id); return push(); },
    saveSettings: async s => { settings = s; onS(s); }
  };
}
