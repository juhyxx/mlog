// The Firebase project the cloud sync uses (console: Project settings → Your apps → Web app). It isn't
// secret: the data is protected by firestore.rules. null: the app has no cloud sync and doesn't offer it.
export const firebaseConfig = {
  apiKey: 'AIzaSyBNdGyKt69t_yqClAvaQPLmVBYE5dPesQs',
  authDomain: 'mlog-e4398.firebaseapp.com',
  projectId: 'mlog-e4398',
  appId: '1:613325955465:web:e973899783ed4da98b0158',
};

// The project's OAuth client for Google sign-in (Google Cloud console: APIs & Services → Credentials →
// Web client). The app's address has to be among its Authorized redirect URIs.
export const googleClientId = '613325955465-67at3mace69tuiveacgchcr54ivmnvc1.apps.googleusercontent.com';
