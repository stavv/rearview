import type { FirebaseOptions } from "firebase/app";
import { initializeApp } from "firebase/app";
import {
  type Auth,
  deleteUser,
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";

/** Firebase Auth with Google sign-in only. */
export class AuthService {
  private readonly auth: Auth;

  constructor(options: FirebaseOptions) {
    this.auth = getAuth(initializeApp(options));
  }

  get user(): User | null {
    return this.auth.currentUser;
  }

  onChange(listener: (user: User | null) => void): void {
    onAuthStateChanged(this.auth, listener, (error) => {
      console.error("Auth state error", error);
    });
  }

  async signIn(): Promise<void> {
    await signInWithPopup(this.auth, new GoogleAuthProvider());
  }

  async signOut(): Promise<void> {
    await signOut(this.auth);
  }

  /**
   * Firebase only deletes a user who signed in recently, so this asks Google again first.
   * Call it first thing in the tap: browsers block popups opened later.
   */
  async confirmIdentity(): Promise<void> {
    const user = this.requireUser();
    await reauthenticateWithPopup(user, new GoogleAuthProvider());
  }

  /** Deletes the Firebase user; signs out as a result. */
  async deleteUser(): Promise<void> {
    await deleteUser(this.requireUser());
  }

  private requireUser(): User {
    const user = this.auth.currentUser;
    if (!user) throw new Error("not signed in");
    return user;
  }

  /** The ID token for API calls; Firebase caches it and renews it every hour. */
  readonly getToken = async (forceRefresh: boolean): Promise<string> => {
    const user = this.auth.currentUser;
    if (!user) throw new Error("not signed in");
    return user.getIdToken(forceRefresh);
  };
}
