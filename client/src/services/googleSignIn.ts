import { Platform } from 'react-native';

// The native Google account picker (Android). The web build only loads screens to make its route manifest,
// so there the module isn't loaded at all.
const Google: typeof import('@react-native-google-signin/google-signin') | null =
  Platform.OS === 'web' ? null : require('@react-native-google-signin/google-signin'); // eslint-disable-line @typescript-eslint/no-require-imports

let configured = false;

export class GoogleSignInError extends Error {}

/** The Google ID token for the account the person picks, or null if they closed the picker. */
export async function getGoogleIdToken(): Promise<string | null> {
  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  if (!Google || !webClientId) throw new GoogleSignInError("Google sign-in isn't set up in this build.");
  const { GoogleSignin, isCancelledResponse, isErrorWithCode, statusCodes } = Google;
  if (!configured) {
    GoogleSignin.configure({ webClientId });
    configured = true;
  }
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // a fresh pick each time, so someone with two Google accounts can choose
    await GoogleSignin.signOut().catch(() => {});
    const response = await GoogleSignin.signIn();
    if (isCancelledResponse(response)) return null;
    if (!response.data.idToken) throw new GoogleSignInError('Google didn’t return a sign-in token. Please try again.');
    return response.data.idToken;
  } catch (e) {
    if (e instanceof GoogleSignInError) throw e;
    if (isErrorWithCode(e) && e.code === statusCodes.IN_PROGRESS) return null;
    if (isErrorWithCode(e) && e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
      throw new GoogleSignInError('Google Play services is needed to sign in with Google.');
    }
    throw new GoogleSignInError('Google sign-in didn’t work. Please try again.');
  }
}
