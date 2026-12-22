import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore/lite';
import { dbLite, isFirebaseConfigured, IS_AI_STUDIO_PRACTICE_MODE, officeAuth, setCloudApproved } from '../firebase';

// Per-user cloud auth: USER ID (BD No) + PIN (>=6) maps to a personal
// Firebase Auth account. No shared credential exists in the bundle.
// Access to cloud data additionally requires approved_users/{uid}
// (admin-approved), enforced by Firestore rules.
export const cloudEmailForBd = (bd: string) =>
  `u${String(bd).replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}@baf-sta-sudharam.app`;

type Status = 'checking' | 'form' | 'pending' | 'approved' | 'local';

interface Props {
  bdNo: string;
  name?: string;
  rank?: string;
  trade?: string;
  children: React.ReactNode;
}

export const CloudAuthGate: React.FC<Props> = ({ bdNo, name, rank, trade, children }) => {
  const cloudOn = isFirebaseConfigured && !IS_AI_STUDIO_PRACTICE_MODE && Boolean(officeAuth) && Boolean(dbLite);
  const [status, setStatus] = useState<Status>(cloudOn ? 'checking' : 'local');
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<string>('');
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showApprovals, setShowApprovals] = useState(false);
  const [requests, setRequests] = useState<any[]>([]);

  const checkApproval = async (u: User) => {
    try {
      const snap = await getDoc(doc(dbLite, 'approved_users', u.uid));
      if (snap.exists()) {
        setRole(String(snap.data()?.role || 'user'));
        setCloudApproved(true);
        setStatus('approved');
        return true;
      }
    } catch { /* rules may deny until published */ }
    setCloudApproved(false);
    // Record / refresh own access request for the admin.
    try {
      await setDoc(doc(dbLite, 'access_requests', u.uid), {
        uid: u.uid, bdNo, name: name || '', rank: rank || '', trade: trade || '',
        status: 'pending', updatedAt: new Date().toISOString(),
      }, { merge: true });
    } catch { /* shown as pending anyway */ }
    setStatus('pending');
    return false;
  };

  useEffect(() => {
    if (!cloudOn) return;
    const unsub = onAuthStateChanged(officeAuth, async (u) => {
      setUser(u);
      if (u && u.email === cloudEmailForBd(bdNo)) {
        await checkApproval(u);
      } else {
        if (u) { try { await signOut(officeAuth); } catch {} }
        setCloudApproved(false);
        setStatus((s) => (s === 'local' ? s : 'form'));
      }
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bdNo]);

  const submit = async () => {
    setErr('');
    if (pin.length < 6) { setErr('নতুন PIN কমপক্ষে ৬ অক্ষরের হতে হবে।'); return; }
    if (mode === 'register' && pin !== pin2) { setErr('দুই PIN মিলছে না।'); return; }
    setBusy(true);
    try {
      const email = cloudEmailForBd(bdNo);
      const cred = mode === 'register'
        ? await createUserWithEmailAndPassword(officeAuth, email, pin)
        : await signInWithEmailAndPassword(officeAuth, email, pin);
      setUser(cred.user);
      await checkApproval(cred.user);
    } catch (e: any) {
      const code = String(e?.code || '');
      if (code.includes('email-already-in-use')) { setMode('login'); setErr('এই USER ID-র cloud account আগেই তৈরি আছে — "আগে PIN বসানো আছে" দিয়ে login করো। PIN ভুলে গেলে admin-কে বলো।'); }
      else if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) setErr('PIN ভুল, অথবা account এখনো তৈরি হয়নি। প্রথমবার হলে "প্রথমবার / নতুন PIN" বেছে নাও।');
      else if (code.includes('weak-password')) setErr('PIN আরও শক্ত করো (কমপক্ষে ৬ অক্ষর)।');
      else if (code.includes('too-many-requests')) setErr('অনেকবার চেষ্টা হয়েছে, কিছুক্ষণ পরে আবার চেষ্টা করো।');
      else setErr('Cloud login হয়নি। Internet check করে আবার চেষ্টা করো।');
    } finally { setBusy(false); }
  };

  const loadRequests = async () => {
    try {
      const snap = await getDocs(collection(dbLite, 'access_requests'));
      setRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r: any) => r.status === 'pending'));
    } catch { setRequests([]); }
  };

  const decide = async (r: any, approve: boolean, asAdmin = false) => {
    try {
      if (approve) {
        await setDoc(doc(dbLite, 'approved_users', r.id), {
          uid: r.id, bdNo: r.bdNo || '', name: r.name || '',
          role: asAdmin ? 'admin' : 'user',
          approvedBy: user?.uid || '', approvedAt: new Date().toISOString(),
        });
      }
      await updateDoc(doc(dbLite, 'access_requests', r.id), { status: approve ? 'approved' : 'rejected', updatedAt: new Date().toISOString() });
      await loadRequests();
    } catch { /* rules deny non-admin */ }
  };

  if (status === 'approved' || status === 'local') {
    return (
      <>
        {children}
        {status === 'approved' && role === 'admin' && (
          <>
            <button
              onClick={() => { setShowApprovals(true); void loadRequests(); }}
              className="fixed bottom-4 right-4 z-[90] px-3 py-2 rounded-full bg-emerald-700 text-white text-xs font-bold shadow-lg"
            >Cloud Approvals</button>
            {showApprovals && (
              <div className="fixed inset-0 z-[95] bg-black/50 flex items-center justify-center p-4" onClick={() => setShowApprovals(false)}>
                <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 max-h-[80vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 mb-3">Cloud Access Requests</h3>
                  {requests.length === 0 && <p className="text-sm text-slate-500">কোনো pending request নেই।</p>}
                  {requests.map((r) => (
                    <div key={r.id} className="border rounded-xl p-3 mb-2 text-sm">
                      <div className="font-bold">{r.rank} {r.name}</div>
                      <div className="text-slate-500">BD No: {r.bdNo} · {r.trade}</div>
                      <div className="flex gap-2 mt-2">
                        <button className="px-3 py-1 rounded bg-emerald-600 text-white font-bold" onClick={() => decide(r, true)}>Approve</button>
                        <button className="px-3 py-1 rounded bg-slate-600 text-white font-bold" onClick={() => decide(r, true, true)}>Approve as Admin</button>
                        <button className="px-3 py-1 rounded bg-red-600 text-white font-bold" onClick={() => decide(r, false)}>Reject</button>
                      </div>
                    </div>
                  ))}
                  <button className="mt-3 w-full py-2 rounded bg-slate-200 dark:bg-slate-800 font-bold" onClick={() => setShowApprovals(false)}>Close</button>
                </div>
              </div>
            )}
          </>
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50 dark:bg-slate-950">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-sm w-full p-6">
        <h2 className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400">BAF STA SUDHARAM</h2>
        <p className="text-sm text-slate-500 mt-1">Cloud sync-এর জন্য নিজের PIN দিয়ে login করো। USER ID: <b>{bdNo}</b></p>
        {status === 'checking' && <p className="mt-4 text-sm">Checking…</p>}
        {status === 'pending' && (
          <div className="mt-4 text-sm space-y-3">
            <p>তোমার cloud account তৈরি হয়েছে, এখন <b>admin approval</b> লাগবে। Approve হলে cloud data sync হবে।</p>
            <p className="text-xs break-all bg-slate-100 dark:bg-slate-800 rounded p-2">UID: {user?.uid}</p>
            <button className="w-full py-2 rounded bg-emerald-600 text-white font-bold" onClick={() => user && checkApproval(user)}>আবার check করো</button>
            <button className="w-full py-2 rounded bg-slate-200 dark:bg-slate-800 font-bold" onClick={() => setStatus('local')}>আপাতত local-only চালাও (sync হবে না)</button>
          </div>
        )}
        {status === 'form' && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs font-bold">
              <button onClick={() => setMode('register')} className={`py-2 rounded ${mode === 'register' ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-800'}`}>প্রথমবার / নতুন PIN</button>
              <button onClick={() => setMode('login')} className={`py-2 rounded ${mode === 'login' ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-800'}`}>আগে PIN বসানো আছে</button>
            </div>
            {mode === 'register' && <p className="text-xs text-amber-600">পুরনো PIN আর নিরাপদ নয় — নতুন কমপক্ষে ৬ অক্ষরের PIN বসাও।</p>}
            <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN (কমপক্ষে ৬ অক্ষর)" className="w-full border rounded-lg px-3 py-2 dark:bg-slate-800" autoComplete="current-password" />
            {mode === 'register' && (
              <input type="password" value={pin2} onChange={(e) => setPin2(e.target.value)} placeholder="নতুন PIN আবার লিখো" className="w-full border rounded-lg px-3 py-2 dark:bg-slate-800" autoComplete="new-password" />
            )}
            {err && <p className="text-xs text-red-600">{err}</p>}
            <button disabled={busy} onClick={submit} className="w-full py-2 rounded bg-emerald-600 text-white font-bold disabled:opacity-50">{busy ? 'Wait…' : mode === 'register' ? 'নতুন PIN বসিয়ে account তৈরি করো' : 'Cloud Login'}</button>
            <button className="w-full py-2 rounded bg-slate-200 dark:bg-slate-800 font-bold text-sm" onClick={() => setStatus('local')}>আপাতত local-only চালাও (sync হবে না)</button>
          </div>
        )}
      </div>
    </div>
  );
};
