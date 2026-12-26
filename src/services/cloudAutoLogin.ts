// Silent cloud auto-login (2026-12-23).
//
// The user never sees a cloud PIN screen. When the normal USER ID + PIN
// login matches an Active user in Master Panel > User Management, this
// signs in (or creates) that user's own Firebase Auth account behind the
// scenes and starts sync silently.
//
// - Cloud password is DERIVED from BD No + PIN (SHA-256), so a short PIN
//   still satisfies Firebase's >=6 character password rule. The plain PIN
//   is never stored in the cloud.
// - Auto-approval: an admin session mirrors the Active User Management
//   list to Firestore `active_users/{bdNo}` (role + PIN verifiers = hashes
//   of the derived password, never the PIN itself). Firestore rules let a
//   signed-in account approve itself only when its email matches the BD No
//   AND it presents a PIN verifier that matches the mirrored active list.
//   Public signup alone still grants nothing.
// - Accounts created earlier with a raw >=6 PIN are migrated: if the
//   derived password fails but the raw PIN signs in, the password is
//   updated to the derived one. Same when a session is already signed in.
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updatePassword,
  User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import {
  dbLite,
  getMasterCredentials,
  getMasterDisplayName,
  getMasterDisplayRank,
  getMasterUserId,
  IS_AI_STUDIO_PRACTICE_MODE,
  isFirebaseConfigured,
  officeAuth,
  setCloudApproved,
  setCloudAuthPending,
} from '../firebase';
import { getDetailedUsers } from '../utils/authSession';

export const cleanBdNo = (bd: string) =>
  String(bd || '').replace(/^BD\/?/i, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

export const cloudEmailForBd = (bd: string) =>
  `u${cleanBdNo(bd)}@baf-sta-sudharam.app`;

const cloudOn = () =>
  isFirebaseConfigured && !IS_AI_STUDIO_PRACTICE_MODE && Boolean(officeAuth) && Boolean(dbLite);

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Firebase password derived from BD No + PIN. Never the plain PIN. */
export async function derivedCloudPassword(bdNo: string, pin: string): Promise<string> {
  return `BsS!${await sha256Hex(`baf-sta-sudharam:${cleanBdNo(bdNo)}:${pin}`)}`;
}

/** Hash of the derived password; mirrored by admin, checked by rules. */
export async function pinVerifier(bdNo: string, pin: string): Promise<string> {
  return sha256Hex(await derivedCloudPassword(bdNo, pin));
}

const ADMIN_ROLES = ['OWNER', 'SUPER_ADMIN', 'ADMIN', 'master_owner'];
export const cloudRoleOf = (bdNo: string, role?: string): 'admin' | 'user' =>
  cleanBdNo(bdNo) === cleanBdNo(getMasterUserId()) || ADMIN_ROLES.includes(String(role || ''))
    ? 'admin'
    : 'user';

export interface AutoLoginInfo {
  bdNo: string;
  pin: string; // canonical PIN from User Management (typed PIN for Master)
  name?: string;
  rank?: string;
  trade?: string;
  role?: string;
}

const approvedCacheKey = (bdNo: string) => `baf_cloud_approved_${cleanBdNo(bdNo)}`;

export function markCloudApproved(bdNo: string, approved: boolean): void {
  setCloudApproved(approved);
  try {
    if (approved) localStorage.setItem(approvedCacheKey(bdNo), '1');
    else localStorage.removeItem(approvedCacheKey(bdNo));
  } catch { /* ignore */ }
}

/**
 * Mirror every Active User Management user to Firestore active_users so
 * they can auto-approve on their own first login. Admin session only
 * (enforced by rules; silently no-ops for everyone else).
 * PINs are mirrored only as verifiers (hashes), never plain.
 */
export async function mirrorActiveUsersToCloud(): Promise<void> {
  if (!cloudOn() || !officeAuth.currentUser) return;
  try {
    const me = await getDoc(doc(dbLite, 'approved_users', officeAuth.currentUser.uid));
    if (!me.exists() || me.data()?.role !== 'admin') return;

    const users = getDetailedUsers().filter((u) => u.status === 'ACTIVE');
    const entries = new Map<string, { bdNo: string; name: string; rank: string; trade: string; role: string; pins: string[] }>();
    for (const u of users) {
      const bd = cleanBdNo(u.bdNo);
      if (!bd) continue;
      // Every PIN the local login accepts for this user (stored PIN,
      // latest PIN, and the BD-No default), so auto-approval matches
      // whichever one was typed. Verifiers only leave this device.
      const pins = [u.pin, u.password, u.latestPin, bd.replace(/\D/g, '')]
        .map((p) => String(p || '').trim())
        .filter(Boolean);
      entries.set(bd, {
        bdNo: bd, name: u.name || '', rank: u.rank || '', trade: u.trade || '',
        role: cloudRoleOf(bd, u.role), pins: [...new Set(pins)],
      });
    }
    // Master 48456 is always an active admin.
    const masterBd = cleanBdNo(getMasterUserId());
    const creds = getMasterCredentials();
    const masterPins = [creds.masterPin, masterBd].map((p) => String(p || '').trim()).filter(Boolean);
    entries.set(masterBd, {
      bdNo: masterBd, name: getMasterDisplayName(), rank: getMasterDisplayRank(),
      trade: 'System Control', role: 'admin', pins: [...new Set(masterPins)],
    });

    const now = new Date().toISOString();
    await Promise.all([...entries.values()].map(async (e) => {
      const pinVerifiers = await Promise.all(e.pins.map((p) => pinVerifier(e.bdNo, p)));
      await setDoc(doc(dbLite, 'active_users', e.bdNo), {
        bdNo: e.bdNo, name: e.name, rank: e.rank, trade: e.trade,
        role: e.role, status: 'ACTIVE', pinVerifiers, updatedAt: now,
      }, { merge: true });
    }));
  } catch (err) {
    console.warn('[cloudAutoLogin] active-user mirror skipped:', err);
  }
}

/** Check approval; self-approve via the mirrored active list if needed. */
async function ensureApproved(user: User, info: AutoLoginInfo): Promise<boolean> {
  const bd = cleanBdNo(info.bdNo);
  try {
    const snap = await getDoc(doc(dbLite, 'approved_users', user.uid));
    if (snap.exists()) {
      markCloudApproved(bd, true);
      if (snap.data()?.role === 'admin') void mirrorActiveUsersToCloud();
      return true;
    }
  } catch { /* fall through to self-approve attempt */ }

  // Auto-approve: rules accept this only if bd is an Active mirrored user,
  // the account email matches the BD No, role matches the mirror, and the
  // PIN verifier matches. Try the expected role first, then the other.
  const verifier = await pinVerifier(bd, info.pin);
  const expected = cloudRoleOf(bd, info.role);
  for (const role of [expected, expected === 'admin' ? 'user' : 'admin'] as const) {
    try {
      await setDoc(doc(dbLite, 'approved_users', user.uid), {
        bdNo: bd, role, pinVerifier: verifier, autoApproved: true,
        updatedAt: new Date().toISOString(),
      });
      markCloudApproved(bd, true);
      if (role === 'admin') void mirrorActiveUsersToCloud();
      return true;
    } catch { /* try next role / fall back below */ }
  }

  // Not mirrored yet (admin has not opened the app since the new rules):
  // leave a pending request so Master Panel > Approvals can approve
  // manually. The app itself keeps working locally, no screen shown.
  markCloudApproved(bd, false);
  try {
    await setDoc(doc(dbLite, 'access_requests', user.uid), {
      uid: user.uid, bdNo: bd, name: info.name || '', rank: info.rank || '',
      trade: info.trade || '', status: 'pending', updatedAt: new Date().toISOString(),
    }, { merge: true });
  } catch { /* silent */ }
  return false;
}

/**
 * Sign in / create the user's cloud account silently after a successful
 * local USER ID + PIN login. Fire-and-forget: never blocks, never shows UI.
 */
export function autoCloudLogin(info: AutoLoginInfo): Promise<boolean> {
  // Register the in-flight login so ensureCloudAuth() callers (login sync,
  // Tournament/Book Out pull) wait for it instead of aborting as
  // "not approved" and never retrying.
  const p = autoCloudLoginInner(info);
  setCloudAuthPending(p);
  void p.finally(() => setCloudAuthPending(null)).catch(() => { /* silent */ });
  return p;
}

async function autoCloudLoginInner(info: AutoLoginInfo): Promise<boolean> {
  if (!cloudOn() || !info.bdNo || !info.pin) return false;
  const bd = cleanBdNo(info.bdNo);
  const email = cloudEmailForBd(bd);
  try {
    const derived = await derivedCloudPassword(bd, info.pin);

    // Already signed in as this user: migrate password to derived (so any
    // device can auto-login with ID + PIN) and confirm approval.
    const current = officeAuth.currentUser;
    if (current && current.email === email) {
      try { await updatePassword(current, derived); } catch { /* needs recent login; ignore */ }
      return ensureApproved(current, info);
    }

    let user: User | null = null;
    try {
      user = (await signInWithEmailAndPassword(officeAuth, email, derived)).user;
    } catch {
      try {
        user = (await createUserWithEmailAndPassword(officeAuth, email, derived)).user;
      } catch (createErr: any) {
        // Account exists with an older password (raw >=6 PIN from the old
        // cloud PIN screen). Sign in with the raw PIN once, then migrate.
        if (String(createErr?.code || '').includes('email-already-in-use') && info.pin.length >= 6) {
          try {
            user = (await signInWithEmailAndPassword(officeAuth, email, info.pin)).user;
            try { await updatePassword(user, derived); } catch { /* ignore */ }
          } catch { user = null; }
        }
      }
    }
    if (!user) {
      // Cloud account exists with a different PIN than User Management.
      // Stay silent and local; admin can delete that Auth user in the
      // Firebase Console, then the next ID + PIN login recreates it.
      markCloudApproved(bd, false);
      console.warn('[cloudAutoLogin] cloud account exists with different PIN for', bd);
      return false;
    }
    return ensureApproved(user, info);
  } catch (err) {
    console.warn('[cloudAutoLogin] silent auto-login failed:', err);
    return false;
  }
}

/** Silent approval check for an already signed-in session (no PIN known). */
export function checkCloudApprovalSilently(bdNo: string): Promise<boolean> {
  const p = checkCloudApprovalSilentlyInner(bdNo);
  setCloudAuthPending(p);
  void p.finally(() => setCloudAuthPending(null)).catch(() => { /* silent */ });
  return p;
}

async function checkCloudApprovalSilentlyInner(bdNo: string): Promise<boolean> {
  if (!cloudOn()) return false;
  const user = officeAuth.currentUser;
  if (!user || user.email !== cloudEmailForBd(bdNo)) {
    markCloudApproved(bdNo, false);
    return false;
  }
  try {
    const snap = await getDoc(doc(dbLite, 'approved_users', user.uid));
    const ok = snap.exists();
    markCloudApproved(bdNo, ok);
    if (ok && snap.data()?.role === 'admin') void mirrorActiveUsersToCloud();
    return ok;
  } catch {
    return false;
  }
}
