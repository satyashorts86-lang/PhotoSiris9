// Dark system bars for PhotoSiris9: the app sits between the status bar and the navigation bar
// (capacitor.config.json → android.adjustMarginsForEdgeToEdge = "force"), and the bars get a dark background with light icons.
import fs from 'fs';
const f = 'android/app/src/main/res/values/styles.xml';
let s = fs.readFileSync(f, 'utf8');
const items = `
        <item name="android:windowBackground">#0d0e12</item>
        <item name="android:statusBarColor">#0d0e12</item>
        <item name="android:navigationBarColor">#0d0e12</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowLightNavigationBar">false</item>`;
s = s.replace(/(<style name="AppTheme\.NoActionBar"[^>]*>)/, `$1${items}`);
if (!s.includes('#0d0e12')) throw new Error('styles.xml: AppTheme.NoActionBar not found');
fs.writeFileSync(f, s);
console.log('styles.xml patched');

// Google sign-in returns to the app through com.photosiris9.app://auth
const mf = 'android/app/src/main/AndroidManifest.xml';
let m = fs.readFileSync(mf, 'utf8');
const filter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.photosiris9.app" android:host="auth" />
            </intent-filter>
`;
if (!m.includes('com.photosiris9.app" android:host="auth"')) {
  const i = m.indexOf('</activity>'); if (i < 0) throw new Error('AndroidManifest: </activity> not found');
  m = m.slice(0, i) + filter + '        ' + m.slice(i);
  fs.writeFileSync(mf, m);
}
console.log('AndroidManifest.xml patched');
