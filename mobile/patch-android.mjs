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
