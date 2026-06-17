const firebaseConfig = {
  apiKey: "AIzaSyDv_7txbhqYcLpsnV5HiOvO1zxuPNRDigQ",
  authDomain: "kakeibo-98d56.firebaseapp.com",
  projectId: "kakeibo-98d56",
  storageBucket: "kakeibo-98d56.firebasestorage.app",
  messagingSenderId: "44124494423",
  appId: "1:44124494423:web:b6258ea29a3ed20681a112"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// オフライン対応(複数タブ間でのキャッシュ共有)
db.enablePersistence({ synchronizeTabs: true }).catch((err) => {
  console.warn("Firestore persistence not enabled:", err.code);
});
