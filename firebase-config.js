import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyCfGTIbo_Jre7pxte1qxs54Z2VdnrcVYYc",
  authDomain: "online-services-f4dfe.firebaseapp.com",
  projectId: "online-services-f4dfe",
  storageBucket: "online-services-f4dfe.firebasestorage.app",
  messagingSenderId: "552544599172",
  appId: "1:552544599172:web:db94c0f9f33fc85b5d96d1",
  databaseURL: "https://online-services-f4dfe-default-rtdb.firebaseio.com"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const rtdb = getDatabase(app);