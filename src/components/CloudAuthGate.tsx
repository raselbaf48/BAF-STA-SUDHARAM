import React, { useEffect } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { IS_AI_STUDIO_PRACTICE_MODE, isFirebaseConfigured, officeAuth } from '../firebase';
import {
  checkCloudApprovalSilently,
  cloudEmailForBd,
  markCloudApproved,
  mirrorActiveUsersToCloud,
} from '../services/cloudAutoLogin';

// Invisible cloud session keeper (2026-12-23). There is NO cloud PIN
// screen anymore: the normal USER ID + PIN login auto-signs-in to the
// cloud behind the scenes (services/cloudAutoLogin.ts, called from
// UserLoginGate). This component only renders the app and silently keeps
// the approval flag / admin active-user mirror up to date.
export { cloudEmailForBd };

interface Props {
  bdNo: string;
  name?: string;
  rank?: string;
  trade?: string;
  children: React.ReactNode;
}

export const CloudAuthGate: React.FC<Props> = ({ bdNo, children }) => {
  const cloudOn = isFirebaseConfigured && !IS_AI_STUDIO_PRACTICE_MODE && Boolean(officeAuth);

  useEffect(() => {
    if (!cloudOn) return;
    const unsub = onAuthStateChanged(officeAuth, (u) => {
      if (u && u.email === cloudEmailForBd(bdNo)) {
        void checkCloudApprovalSilently(bdNo);
      } else {
        // Signed in as someone else (previous user on this device):
        // never sync under the wrong account.
        markCloudApproved(bdNo, false);
        if (u && officeAuth.currentUser?.uid === u.uid) {
          void signOut(officeAuth).catch(() => { /* silent */ });
        }
      }
    });
    // User Management changed (add/edit/remove/status): admin session
    // re-mirrors the Active list so new users auto-approve on login.
    const onUsersChanged = () => { void mirrorActiveUsersToCloud(); };
    window.addEventListener('baf_detailed_users_changed', onUsersChanged);
    return () => {
      unsub();
      window.removeEventListener('baf_detailed_users_changed', onUsersChanged);
    };
  }, [bdNo, cloudOn]);

  return <>{children}</>;
};
