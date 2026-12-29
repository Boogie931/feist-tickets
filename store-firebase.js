// Live data: Google sign-in plus the shared Firestore collections.
import * as F from './vendor/firebase.js?v=20261229194747';
import { firebaseConfig } from './config.js?v=20261229194747';

export function firebaseStore() {
  // Named app, so signing out here does not sign anyone out of Route CRM.
  const app = F.initializeApp(firebaseConfig, 'feist-tickets');
  const auth = F.getAuth(app);
  const db = F.initializeFirestore(app, {
    localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() })
  });
  const local = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('emulator');
  if (local) {
    F.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    F.connectFirestoreEmulator(db, '127.0.0.1', 8080);
    window.testSignIn = email => F.signInWithCredential(auth, F.GoogleAuthProvider.credential(
      JSON.stringify({ sub: email, email, email_verified: true, name: email.split('@')[0] })));
  }
  const tickets = F.collection(db, 'tickets');
  const settings = F.doc(db, 'settings', 'tickets');
  const ticket = id => F.doc(db, 'tickets', id);

  return {
    onUser: cb => F.onAuthStateChanged(auth, u => cb(u && { email: u.email, name: u.displayName || u.email.split('@')[0] })),
    signIn() {
      const p = new F.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      return F.signInWithPopup(auth, p);
    },
    async signOut() {
      await F.signOut(auth);
      await F.terminate(db);
      await F.clearIndexedDbPersistence(db).catch(() => {});
      location.reload();
    },
    watch(onTickets, onSettings, onError) {
      const a = F.onSnapshot(tickets, s => onTickets(s.docs.map(d => ({ ...d.data(), id: d.id }))), onError);
      const b = F.onSnapshot(settings, s => onSettings(s.data() || {}), () => {});
      return () => { a(); b(); };
    },
    create: t => F.setDoc(F.doc(tickets), t),
    update: (id, patch, entry) => F.updateDoc(ticket(id), { ...patch, log: F.arrayUnion(entry) }),
    markSeen: (id, key, n) => F.updateDoc(ticket(id), { [`seen.${key}`]: n }),
    remove: id => F.deleteDoc(ticket(id)),
    saveSettings: s => F.setDoc(settings, s)
  };
}
