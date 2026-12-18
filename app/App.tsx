import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, Alert, SafeAreaView, ActivityIndicator, Image } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { StatusBar } from 'expo-status-bar';
import { api, getToken, setToken, today } from './api';

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const G = '#12a05c';
type Tab = 'diary' | 'add' | 'progress' | 'me';

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => { getToken().then(t => setAuthed(!!t)); }, []);
  if (authed === null) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;
  return <Main onLogout={async () => { await setToken(null); setAuthed(false); }} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [reg, setReg] = useState(false);
  const go = async () => {
    try { const r = await api(reg ? '/auth/register' : '/auth/login', 'POST', { email, password: pw }); await setToken(r.token); onDone(); }
    catch (e: any) { Alert.alert('Error', e.message); }
  };
  return (<SafeAreaView style={s.center}><Text style={s.logo}>🥗 CalorieSnap</Text>
    <TextInput style={s.input} placeholder="Email" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
    <TextInput style={s.input} placeholder="Password (8+ chars)" secureTextEntry value={pw} onChangeText={setPw} />
    <Btn t={reg ? 'Create account' : 'Log in'} onPress={go} />
    <TouchableOpacity onPress={() => setReg(!reg)}><Text style={{ color: G, margin: 12 }}>{reg ? 'Have an account? Log in' : 'New here? Sign up'}</Text></TouchableOpacity></SafeAreaView>);
}

const Btn = ({ t, onPress, alt }: any) => <TouchableOpacity style={[s.btn, alt && { backgroundColor: '#555' }]} onPress={onPress}><Text style={s.btnT}>{t}</Text></TouchableOpacity>;

function Main({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('diary');
  const [day, setDay] = useState<any>({ entries: [], exercise: [], goal: 2000 });
  const reload = useCallback(async () => { try { setDay(await api('/day/' + today())); } catch (e: any) { Alert.alert('Sync error', e.message); } }, []);
  useEffect(() => { reload(); }, [reload, tab]);
  return (<SafeAreaView style={{ flex: 1, backgroundColor: '#f4f6f8' }}><StatusBar style="dark" />
    <View style={{ flex: 1 }}>
      {tab === 'diary' && <Diary day={day} reload={reload} />}
      {tab === 'add' && <Add onAdded={() => { reload(); setTab('diary'); }} />}
      {tab === 'progress' && <Progress goal={day.goal} />}
      {tab === 'me' && <Me goal={day.goal} reload={reload} onLogout={onLogout} />}
    </View>
    <View style={s.tabs}>{(['diary', 'add', 'progress', 'me'] as Tab[]).map(t =>
      <TouchableOpacity key={t} style={{ flex: 1, padding: 14 }} onPress={() => setTab(t)}><Text style={{ textAlign: 'center', color: tab === t ? G : '#666', fontWeight: '600' }}>{t.toUpperCase()}</Text></TouchableOpacity>)}</View></SafeAreaView>);
}

function Diary({ day, reload }: any) {
  const eaten = day.entries.reduce((a: number, e: any) => a + e.kcal, 0);
  const burned = day.exercise.reduce((a: number, e: any) => a + e.kcal, 0);
  const net = Math.round(eaten - burned), left = day.goal - net;
  const sum = (k: string) => Math.round(day.entries.reduce((a: number, e: any) => a + (e[k] || 0), 0));
  const del = async (path: string) => { await api(path, 'DELETE'); reload(); };
  return (<ScrollView contentContainerStyle={{ padding: 12 }}>
    <View style={s.card}><Text style={s.big}>{left} kcal left</Text>
      <Text style={s.muted}>Goal {day.goal} − Food {Math.round(eaten)} + Exercise {Math.round(burned)}</Text>
      <View style={s.bar}><View style={{ height: 12, backgroundColor: left < 0 ? '#c33' : G, width: `${Math.min(100, Math.max(0, net / day.goal * 100))}%` }} /></View>
      <Text style={s.muted}>P {sum('p')}g · C {sum('c')}g · F {sum('f')}g</Text></View>
    {MEALS.map(m => { const L = day.entries.filter((e: any) => e.meal === m); return (
      <View key={m} style={s.card}><Text style={s.h}>{m[0].toUpperCase() + m.slice(1)} · {Math.round(L.reduce((a: number, e: any) => a + e.kcal, 0))} kcal</Text>
        {L.map((e: any) => <View key={e.id} style={s.row}><Text style={{ flex: 1 }}>{e.name}</Text><Text>{Math.round(e.kcal)}  </Text>
          <TouchableOpacity onPress={() => del('/entries/' + e.id)}><Text style={{ color: '#c33' }}>✕</Text></TouchableOpacity></View>)}</View>); })}
    <View style={s.card}><Text style={s.h}>Exercise</Text>
      {day.exercise.map((e: any) => <View key={e.id} style={s.row}><Text style={{ flex: 1 }}>{e.name} ({e.minutes} min)</Text><Text>−{Math.round(e.kcal)}  </Text>
        <TouchableOpacity onPress={() => del('/exercise/' + e.id)}><Text style={{ color: '#c33' }}>✕</Text></TouchableOpacity></View>)}</View>
  </ScrollView>);
}

type Food = { name: string; kcal: number; p: number; c: number; f: number; source: string; serving?: string };

function Add({ onAdded }: { onAdded: () => void }) {
  const [mode, setMode] = useState<'menu' | 'scan' | 'search' | 'manual' | 'exercise' | 'review'>('menu');
  const [meal, setMeal] = useState('lunch');
  const [cands, setCands] = useState<Food[]>([]);
  const [busy, setBusy] = useState(false);
  const [perm, askPerm] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [q, setQ] = useState(''); const [n, setN] = useState(''); const [k, setK] = useState(''); const [mins, setMins] = useState('');

  const log = async (f: Food, mult = 1) => {
    await api('/entries', 'POST', { date: today(), meal, name: f.name, kcal: f.kcal * mult, p: f.p * mult, c: f.c * mult, f: f.f * mult, source: f.source });
  };
  const onCode = async ({ data }: { data: string }) => {
    if (scanned) return; setScanned(true); setBusy(true);
    try { const f = await api('/food/barcode/' + data); setCands([f]); setMode('review'); }
    catch { Alert.alert('Not found', 'Product not in database. Try search or a photo.'); setMode('menu'); }
    setBusy(false);
  };
  const photo = async (camera: boolean) => {
    const p = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!p.granted) return Alert.alert('Permission needed');
    const r = await (camera ? ImagePicker.launchCameraAsync({ quality: 0.7 }) : ImagePicker.launchImageLibraryAsync({ quality: 0.7 }));
    if (r.canceled) return;
    setBusy(true);
    try {
      const img = await ImageManipulator.manipulateAsync(r.assets[0].uri, [{ resize: { width: 1024 } }], { base64: true, compress: 0.7, format: ImageManipulator.SaveFormat.JPEG });
      const res = await api('/ai/estimate', 'POST', { imageBase64: img.base64 });
      setCands((res.items || []).map((i: any) => ({ name: `${i.name} (~${i.grams}g, ${i.confidence} conf.)`, kcal: i.kcal, p: i.p, c: i.c, f: i.f, source: 'photo' })));
      setMode('review');
    } catch (e: any) { Alert.alert('Estimate failed', e.message); }
    setBusy(false);
  };
  const search = async () => { setBusy(true); try { setCands(await api('/food/search?q=' + encodeURIComponent(q))); setMode('review'); } catch (e: any) { Alert.alert('Error', e.message); } setBusy(false); };

  if (busy) return <ActivityIndicator style={{ flex: 1 }} size="large" color={G} />;
  if (mode === 'scan') {
    if (!perm?.granted) return <View style={s.center}><Btn t="Allow camera" onPress={askPerm} /></View>;
    return (<View style={{ flex: 1 }}><CameraView style={{ flex: 1 }} onBarcodeScanned={onCode}
      barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128'] }} /><Btn alt t="Cancel" onPress={() => setMode('menu')} /></View>);
  }
  if (mode === 'review') return (<ScrollView contentContainerStyle={{ padding: 12 }}>
    <Text style={s.h}>Add to {meal}</Text>
    {cands.length === 0 && <Text>No results.</Text>}
    {cands.map((f, i) => <ReviewItem key={i} f={f} onAdd={async (m: number) => { await log(f, m); onAdded(); }} />)}
    <Btn alt t="Back" onPress={() => setMode('menu')} /></ScrollView>);
  if (mode === 'search') return (<View style={{ padding: 12 }}><TextInput style={s.input} placeholder="Search foods" value={q} onChangeText={setQ} /><Btn t="Search" onPress={search} /><Btn alt t="Back" onPress={() => setMode('menu')} /></View>);
  if (mode === 'manual') return (<View style={{ padding: 12 }}><TextInput style={s.input} placeholder="Food name" value={n} onChangeText={setN} /><TextInput style={s.input} placeholder="Calories" keyboardType="numeric" value={k} onChangeText={setK} />
    <Btn t="Add" onPress={async () => { await log({ name: n, kcal: +k, p: 0, c: 0, f: 0, source: 'manual' }); onAdded(); }} /><Btn alt t="Back" onPress={() => setMode('menu')} /></View>);
  if (mode === 'exercise') return (<View style={{ padding: 12 }}><TextInput style={s.input} placeholder="Activity" value={n} onChangeText={setN} /><TextInput style={s.input} placeholder="Calories burned" keyboardType="numeric" value={k} onChangeText={setK} />
    <TextInput style={s.input} placeholder="Minutes" keyboardType="numeric" value={mins} onChangeText={setMins} />
    <Btn t="Add exercise" onPress={async () => { await api('/exercise', 'POST', { date: today(), name: n, kcal: +k, minutes: +mins || 0 }); onAdded(); }} /><Btn alt t="Back" onPress={() => setMode('menu')} /></View>);

  return (<ScrollView contentContainerStyle={{ padding: 12 }}>
    <Text style={s.h}>Meal</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{MEALS.map(m => <TouchableOpacity key={m} onPress={() => setMeal(m)} style={[s.chip, meal === m && { backgroundColor: G }]}><Text style={{ color: meal === m ? '#fff' : '#333' }}>{m}</Text></TouchableOpacity>)}</View>
    <Btn t="📷 Scan barcode" onPress={() => { setScanned(false); setMode('scan'); }} />
    <Btn t="🍽️ Photo of meal" onPress={() => photo(true)} />
    <Btn t="🖼️ Photo from library" onPress={() => photo(false)} />
    <Btn t="🔎 Search foods" onPress={() => setMode('search')} />
    <Btn alt t="＋ Manual entry" onPress={() => setMode('manual')} />
    <Btn alt t="🏃 Log exercise" onPress={() => setMode('exercise')} /></ScrollView>);
}

function ReviewItem({ f, onAdd }: { f: Food; onAdd: (m: number) => void }) {
  const [m, setM] = useState('1');
  return (<View style={s.card}><Text style={s.h}>{f.name}</Text><Text style={s.muted}>{f.serving || ''} · {Math.round(f.kcal)} kcal · P{Math.round(f.p)} C{Math.round(f.c)} F{Math.round(f.f)} · {f.source}</Text>
    <TextInput style={s.input} keyboardType="decimal-pad" value={m} onChangeText={setM} placeholder="Servings" /><Btn t="Add" onPress={() => onAdd(+m || 1)} /></View>);
}

function Progress({ goal }: { goal: number }) {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { api('/history?days=14').then(setRows).catch(() => {}); }, []);
  const max = Math.max(goal, ...rows.map(r => r.kcal), 1);
  return (<ScrollView contentContainerStyle={{ padding: 12 }}><Text style={s.h}>Last 14 days (kcal)</Text>
    <View style={[s.card, { flexDirection: 'row', alignItems: 'flex-end', height: 200 }]}>
      {rows.map(r => <View key={r.date} style={{ flex: 1, alignItems: 'center' }}><View style={{ width: 12, height: r.kcal / max * 160, backgroundColor: r.kcal > goal ? '#c33' : G, borderRadius: 4 }} /><Text style={{ fontSize: 9 }}>{r.date.slice(8)}</Text></View>)}</View>
    <Text style={s.muted}>Average: {rows.length ? Math.round(rows.reduce((a, r) => a + r.kcal, 0) / rows.length) : 0} kcal/day</Text></ScrollView>);
}

function Me({ goal, reload, onLogout }: any) {
  const [g, setG] = useState(String(goal));
  return (<View style={{ padding: 12 }}><Text style={s.h}>Daily calorie goal</Text>
    <TextInput style={s.input} keyboardType="numeric" value={g} onChangeText={setG} />
    <Btn t="Save goal" onPress={async () => { await api('/me/goal', 'PUT', { goal: +g }); reload(); }} />
    <Btn alt t="Log out" onPress={onLogout} />
    <Btn alt t="Delete account & data" onPress={() => Alert.alert('Delete account?', 'This cannot be undone.', [{ text: 'Cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { await api('/me', 'DELETE'); onLogout(); } }])} /></View>);
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', padding: 20 }, logo: { fontSize: 32, textAlign: 'center', marginBottom: 24 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, marginVertical: 6, fontSize: 16 },
  btn: { backgroundColor: G, padding: 14, borderRadius: 10, marginVertical: 5, alignItems: 'center' }, btnT: { color: '#fff', fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 10 }, big: { fontSize: 28, fontWeight: '700' },
  h: { fontSize: 17, fontWeight: '600', marginBottom: 6 }, muted: { color: '#777', marginVertical: 4 },
  row: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderColor: '#eee' }, bar: { height: 12, backgroundColor: '#ddd', borderRadius: 6, overflow: 'hidden', marginVertical: 6 },
  tabs: { flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#ddd' },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: '#e3e7ea', marginRight: 8, marginBottom: 8 },
});
