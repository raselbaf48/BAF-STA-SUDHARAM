import React, { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore/lite';
import { dbLite, isFirebaseConfigured, officeAuth } from '../firebase';
import { getLoginHistory } from '../utils/authSession';
import { CustomSelect } from './CustomPickers';

// Master Control Panel cloud tabs (same system as OfficeMate):
// Approvals (Approve / Make Admin / Reject) + Cloud Users (role toggle /
// remove) over Firestore access_requests + approved_users. Works only when
// the signed-in cloud account is an approved admin (Firestore rules).

interface Req { uid: string; bdNo?: string; name?: string; rank?: string; trade?: string; status?: string; updatedAt?: string; }
interface CloudUser { uid: string; bdNo?: string; role?: string; }

const useCloudAdmin = () => {
  const [requests, setRequests] = useState<Req[]>([]);
  const [users, setUsers] = useState<CloudUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      if (!isFirebaseConfigured || !dbLite) throw new Error('Cloud configured na.');
      if (!officeAuth?.currentUser) throw new Error('Cloud admin sign-in nai. Age nijer USER ID + PIN diye app-e login koro, tarpor Master Admin kholo.');
      const [rq, us] = await Promise.all([
        getDocs(collection(dbLite, 'access_requests')),
        getDocs(collection(dbLite, 'approved_users')),
      ]);
      setRequests(rq.docs.map((d) => ({ uid: d.id, ...(d.data() as any) })).filter((r) => r.status !== 'approved'));
      setUsers(us.docs.map((d) => ({ uid: d.id, ...(d.data() as any) })));
    } catch (e: any) {
      setErr(e?.code === 'permission-denied'
        ? 'Permission nai — signed-in cloud account admin na. Master cloud account diye login kore abar try koro.'
        : String(e?.message || e));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { requests, users, loading, err, load };
};

const wrap = 'bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden';
const th = 'px-3 py-2.5';
const td = 'px-3 py-2.5';

const Notice: React.FC<{ loading: boolean; err: string; load: () => void }> = ({ loading, err, load }) => (
  <>
    {loading && <p className="px-4 py-6 text-sm font-bold text-slate-400">Loading…</p>}
    {!loading && err && (
      <div className="px-4 py-4 space-y-2">
        <p className="text-sm font-bold text-rose-600 dark:text-rose-400">{err}</p>
        <button type="button" onClick={load} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black cursor-pointer">
          <RefreshCw className="w-3.5 h-3.5" /> Abar try koro
        </button>
      </div>
    )}
  </>
);

export const MasterApprovalsPanel: React.FC = () => {
  const { requests, loading, err, load } = useCloudAdmin();
  const [busy, setBusy] = useState('');
  const decide = async (r: Req, role: 'user' | 'admin' | null) => {
    setBusy(r.uid);
    try {
      if (role) {
        await setDoc(doc(dbLite, 'approved_users', r.uid), { role, bdNo: String(r.bdNo || '') });
      }
      await deleteDoc(doc(dbLite, 'access_requests', r.uid));
      await load();
    } catch (e: any) { window.alert(String(e?.message || e)); }
    finally { setBusy(''); }
  };
  return (
    <div className={wrap}>
      <Notice loading={loading} err={err} load={load} />
      {!loading && !err && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
            <thead><tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
              <th className={th}>BD No</th><th className={th}>Rank &amp; Name</th><th className={th}>Trade</th><th className={th}>Action</th>
            </tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.uid} className="border-t border-slate-100 dark:border-slate-800">
                  <td className={`${td} font-black text-emerald-700 dark:text-emerald-300`}>{r.bdNo || '—'}</td>
                  <td className={td}>{r.rank} {r.name}</td>
                  <td className={td}>{r.trade || '—'}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy === r.uid} onClick={() => decide(r, 'user')}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black cursor-pointer disabled:opacity-50">
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button type="button" disabled={busy === r.uid} onClick={() => decide(r, 'admin')}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-200 text-xs font-black cursor-pointer disabled:opacity-50">
                        <ShieldCheck className="w-3.5 h-3.5" /> Make Admin
                      </button>
                      <button type="button" disabled={busy === r.uid} onClick={() => decide(r, null)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-black cursor-pointer disabled:opacity-50">
                        <X className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {requests.length === 0 && (
                <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-400">Pending approval nai.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const MasterCloudUsersPanel: React.FC = () => {
  const { users, loading, err, load } = useCloudAdmin();
  const [busy, setBusy] = useState('');
  const setRole = async (u: CloudUser, role: string) => {
    setBusy(u.uid);
    try { await setDoc(doc(dbLite, 'approved_users', u.uid), { role, bdNo: String(u.bdNo || '') }); await load(); }
    catch (e: any) { window.alert(String(e?.message || e)); }
    finally { setBusy(''); }
  };
  const remove = async (u: CloudUser) => {
    if (!window.confirm(`BD ${u.bdNo || u.uid} cloud access remove korba?`)) return;
    setBusy(u.uid);
    try { await deleteDoc(doc(dbLite, 'approved_users', u.uid)); await load(); }
    catch (e: any) { window.alert(String(e?.message || e)); }
    finally { setBusy(''); }
  };
  return (
    <div className={wrap}>
      <Notice loading={loading} err={err} load={load} />
      {!loading && !err && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
            <thead><tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
              <th className={th}>BD No</th><th className={th}>Role</th><th className={th}>Action</th>
            </tr></thead>
            <tbody>
              {[...users].sort((a, b) => String(a.bdNo).localeCompare(String(b.bdNo))).map((u) => (
                <tr key={u.uid} className="border-t border-slate-100 dark:border-slate-800">
                  <td className={`${td} font-black text-emerald-700 dark:text-emerald-300`}>{u.bdNo || '—'}</td>
                  <td className={td}>
                    <CustomSelect value={u.role === 'admin' ? 'admin' : 'user'} disabled={busy === u.uid}
                      onChange={(e) => setRole(u, e.target.value)}
                      className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold cursor-pointer">
                      <option value="user">USER</option>
                      <option value="admin">ADMIN</option>
                    </CustomSelect>
                  </td>
                  <td className={td}>
                    <button type="button" disabled={busy === u.uid} onClick={() => remove(u)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-black cursor-pointer disabled:opacity-50">
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr><td colSpan={3} className="px-3 py-6 text-center text-slate-400">Cloud user nai.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const MasterLoginHistoryPanel: React.FC = () => {
  const [logs] = useState<any[]>(() => { try { return getLoginHistory() || []; } catch { return []; } });
  return (
    <div className={wrap}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
          <thead><tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
            <th className={th}>BD No</th><th className={th}>Name</th><th className={th}>Time</th><th className={th}>Device</th>
          </tr></thead>
          <tbody>
            {logs.slice(0, 100).map((l, i) => (
              <tr key={l.id || i} className="border-t border-slate-100 dark:border-slate-800">
                <td className={`${td} font-black text-emerald-700 dark:text-emerald-300`}>{l.bdNo || l.userId || '—'}</td>
                <td className={td}>{l.rank ? `${l.rank} ` : ''}{l.name || '—'}</td>
                <td className={td}>{l.timestamp || l.time || l.loginAt ? new Date(l.timestamp || l.time || l.loginAt).toLocaleString() : '—'}</td>
                <td className={td}>{l.device || l.deviceInfo || '—'}</td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-400">Ei device-e login history nai.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="px-3 py-2.5 text-[11px] font-semibold text-slate-400 border-t border-slate-100 dark:border-slate-800">
        Login history ei device-er record theke dekhacche.
      </p>
    </div>
  );
};
