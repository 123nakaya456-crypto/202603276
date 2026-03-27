// View Elements
const listView = document.getElementById('list-view');
const editorView = document.getElementById('editor-view');

// List Controls
const newNoteBtn = document.getElementById('new-note-btn');
const notesList = document.getElementById('notes-list');
const emptyState = document.getElementById('empty-state');

// Editor Controls
const backBtn = document.getElementById('back-btn');
const deleteNoteBtn = document.getElementById('delete-note-btn');
const mergeFilesBtn = document.getElementById('merge-files-btn');
const noteTitleInput = document.getElementById('note-title-input');
const noteDatetime = document.getElementById('note-datetime');

// Recording Controls
const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const copyBtn = document.getElementById('copy-btn');
const downloadBtn = document.getElementById('download-btn');
const shareBtn = document.getElementById('share-btn');
const darkModeBtn = document.getElementById('dark-mode-btn');

const darkOverlay = document.getElementById('dark-overlay');
const exitDarkBtn = document.getElementById('exit-dark-btn');
const darkStatusText = document.getElementById('dark-status-text');
const darkVisualizerCanvas = document.getElementById('dark-visualizer-canvas');
const transcriptionText = document.getElementById('transcription-text');
const statusText = document.getElementById('status-text');
const visualizerCanvas = document.getElementById('visualizer-canvas');
const folderFilesList = document.getElementById('folder-files-list');
const currentRecordingWrapper = document.getElementById('current-recording-wrapper');

let animationId = null;
let phase = 0;

// App State
let notes = [];
let currentNoteId = null;

let isRecording = false;
let wakeLock = null;

let worker = new Worker('./worker.js', { type: 'module' });
let isModelLoaded = false;
let mediaRecorder;
let audioChunks = [];
let audioStream;
let pendingTranscriptions = 0;
let recordingTimer = null;
const CHUNK_DURATION_MS = 600000; // 10 minutes
let globalAudioContext = null;

// Listen to worker
worker.addEventListener('message', (event) => {
    if (event.data.type === 'progress') {
        const p = event.data.data;
        if(p.status === 'progress' && p.progress) {
            statusText.textContent = `AIモデル準備中... ${Math.round(p.progress)}%`;
        } else if(p.status === 'init' || p.status === 'ready') {
            statusText.textContent = `AIモデル初期化中...`;
        }
    } else if (event.data.type === 'loaded') {
        isModelLoaded = true;
        statusText.textContent = "待機中 (AI準備完了)";
        startBtn.disabled = false;
    } else if (event.data.type === 'result') {
        const textVal = event.data.text.trim();
        const targetNoteId = event.data.noteId;
        const durationMs = event.data.duration || 0;
        if (textVal && targetNoteId) {
            const note = notes.find(n => n.id === targetNoteId);
            if(note) {
                note.files.push({ id: Date.now() + Math.random(), text: textVal, createdAt: Date.now(), durationMs: durationMs });
                saveNotes();
                // Render if still on the same note
                if (currentNoteId === targetNoteId) {
                    renderFolderFiles();
                } else {
                    renderNotes(); // Refresh list if they are on list view
                }
            }
        }
        pendingTranscriptions = Math.max(0, pendingTranscriptions - 1);
        updateUIState();
    } else if (event.data.type === 'error') {
        pendingTranscriptions = Math.max(0, pendingTranscriptions - 1);
        updateUIState();
        alert(`AIエラー: ${event.data.error}`);
    }
});

// Initialization
document.addEventListener('DOMContentLoaded', () => {
    initLocalWhisper();
    loadNotes();
    renderNotes();
    stopVisualizer(); // Initialize with flat standby lines
});

// App Logic: Storage & Notes
function loadNotes() {
    const saved = localStorage.getItem('voiceNotes');
    if (saved) {
        notes = JSON.parse(saved);
        notes = notes.map(note => {
            if (note.text !== undefined) {
                note.files = note.text.trim() ? [{ id: Date.now() + Math.random(), text: note.text, createdAt: note.createdAt }] : [];
                delete note.text;
            }
            if (!note.files) note.files = [];
            return note;
        });
        notes.sort((a, b) => b.updatedAt - a.updatedAt);
    }
}

function saveNotes() {
    localStorage.setItem('voiceNotes', JSON.stringify(notes));
}

function renderNotes() {
    notesList.innerHTML = '';
    if (notes.length === 0) {
        emptyState.classList.remove('hidden');
    } else {
        emptyState.classList.add('hidden');
        notes.forEach(note => {
            const card = document.createElement('div');
            card.classList.add('note-card');
            
            const dateStr = new Date(note.createdAt).toLocaleString('ja-JP', { 
                year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute:'2-digit'
            });

            card.innerHTML = `
                <h3>${note.title || '無題のテキスト'}</h3>
                <div class="preview">${note.files && note.files.length > 0 ? note.files[note.files.length - 1].text : 'テキストなし'}</div>
                <div class="date">${dateStr}</div>
            `;
            
            card.addEventListener('click', () => openNote(note.id));
            notesList.appendChild(card);
        });
    }
}

function createNote() {
    const now = Date.now();
    const newNote = {
        id: now.toString(),
        title: '新規フォルダ',
        files: [],
        draft: '',
        createdAt: now,
        updatedAt: now,
        autoGeneratedTitle: true
    };
    notes.unshift(newNote);
    saveNotes();
    openNote(newNote.id);
}

function openNote(id) {
    currentNoteId = id;
    const note = notes.find(n => n.id === id);
    if (!note) return;

    noteTitleInput.value = note.title;
    transcriptionText.value = note.draft || '';
    if (note.draft) currentRecordingWrapper.classList.remove('hidden');
    else currentRecordingWrapper.classList.add('hidden');
    renderFolderFiles();
    
    const dateStr = new Date(note.createdAt).toLocaleString('ja-JP', { 
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute:'2-digit'
    });
    noteDatetime.textContent = `作成日時: ${dateStr}`;

    // Switch views
    listView.classList.remove('active');
    listView.classList.add('hidden');
    editorView.classList.remove('hidden');
    editorView.classList.add('active');
}

function closeNote() {
    if (isRecording) stopRecording();
    saveCurrentNote();
    currentNoteId = null;

    renderNotes();
    
    // Switch views
    editorView.classList.remove('active');
    editorView.classList.add('hidden');
    listView.classList.remove('hidden');
    listView.classList.add('active');
}

function renderFolderFiles() {
    folderFilesList.innerHTML = '';
    const note = notes.find(n => n.id === currentNoteId);
    if (!note || !note.files || note.files.length === 0) return;
    
    note.files.forEach((file, index) => {
        const fileRow = document.createElement('div');
        fileRow.classList.add('file-row');
        
        const dateStr = new Date(file.createdAt).toLocaleString('ja-JP', { 
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute:'2-digit', second:'2-digit'
        });
        
        let durationStr = "";
        if (file.durationMs) {
            const totalSec = Math.floor(file.durationMs / 1000);
            const m = Math.floor(totalSec / 60);
            const s = totalSec % 60;
            durationStr = ` — ⏱️ ${m}分${s.toString().padStart(2, '0')}秒`;
        }
        
        fileRow.innerHTML = `
            <div class="file-header-row">
                <span class="file-date">ファイル ${index + 1} (${dateStr})${durationStr}</span>
                <div class="file-actions">
                    <button class="btn outline copy-file" data-id="${file.id}">コピー</button>
                    <button class="btn outline danger delete-file" data-id="${file.id}">削除</button>
                </div>
            </div>
            <div class="file-content">${file.text}</div>
        `;
        folderFilesList.appendChild(fileRow);
    });

    document.querySelectorAll('.copy-file').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            const fileId = parseFloat(e.target.dataset.id);
            const file = note.files.find(f => f.id === fileId);
            if (file) {
                await navigator.clipboard.writeText(file.text);
                const orig = e.target.textContent;
                e.target.textContent = 'コピー完了';
                setTimeout(() => e.target.textContent = orig, 2000);
            }
        });
    });

    document.querySelectorAll('.delete-file').forEach(btn => {
        btn.addEventListener('click', (e) => {
            if (confirm("このファイルを削除しますか？")) {
                const fileId = parseFloat(e.target.dataset.id);
                note.files = note.files.filter(f => f.id !== fileId);
                saveCurrentNote();
                renderFolderFiles();
            }
        });
    });
}

function saveCurrentNote() {
    if (!currentNoteId) return;
    const noteIndex = notes.findIndex(n => n.id === currentNoteId);
    if (noteIndex > -1) {
        let newTitle = noteTitleInput.value;
        const allText = notes[noteIndex].files.map(f => f.text).join(' ');

        if (notes[noteIndex].autoGeneratedTitle && allText.trim()) {
            newTitle = allText.trim().substring(0, 20).replace(/\n/g, ' ');
            if (allText.trim().length > 20) newTitle += '...';
            noteTitleInput.value = newTitle;
        } else if (notes[noteIndex].autoGeneratedTitle && !allText.trim()) {
            newTitle = '新規フォルダ';
            noteTitleInput.value = newTitle;
        }

        notes[noteIndex].title = newTitle;
        notes[noteIndex].updatedAt = Date.now();
        saveNotes();
    }
}

function saveCurrentDraft() {
    if (!currentNoteId) return;
    const note = notes.find(n => n.id === currentNoteId);
    if (note) {
        note.draft = transcriptionText.value;
        saveNotes();
    }
}

function deleteCurrentNote() {
    if (!currentNoteId) return;
    if (confirm("本当にこのフォルダを削除しますか？")) {
        notes = notes.filter(n => n.id !== currentNoteId);
        saveNotes();
        closeNote();
    }
}

// Event Listeners for Notes Management
newNoteBtn.addEventListener('click', createNote);
backBtn.addEventListener('click', closeNote);
deleteNoteBtn.addEventListener('click', deleteCurrentNote);

mergeFilesBtn.addEventListener('click', () => {
    if (!currentNoteId) return;
    const note = notes.find(n => n.id === currentNoteId);
    if (!note || note.files.length <= 1) {
        alert("繋げるファイルが2つ以上ありません。");
        return;
    }
    if (confirm("全てのファイルを1つに繋げますか？（この操作は元に戻せません）")) {
        const mergedText = note.files.map(f => f.text).join('\n\n');
        const totalDuration = note.files.reduce((sum, f) => sum + (f.durationMs || 0), 0);
        note.files = [{
            id: Date.now(),
            text: mergedText,
            createdAt: note.files[0].createdAt,
            durationMs: totalDuration
        }];
        saveCurrentNote();
        renderFolderFiles();
    }
});

noteTitleInput.addEventListener('input', () => {
    if (currentNoteId) {
        const note = notes.find(n => n.id === currentNoteId);
        if (note) note.autoGeneratedTitle = false;
    }
    saveCurrentNote();
});
transcriptionText.addEventListener('input', saveCurrentDraft);


// App Logic: Local AI (Whisper via Transformers.js)
function initLocalWhisper() {
    statusText.textContent = "AIモデル読み込み中... (初回は時間がかかります)";
    startBtn.disabled = true;
    worker.postMessage({ type: 'load' });
}

async function processAudioChunks(blob, noteId, durationMs) {
    pendingTranscriptions++;
    updateUIState();
    try {
        const arrayBuffer = await blob.arrayBuffer();
        if (!globalAudioContext) globalAudioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
        const audioBuffer = await globalAudioContext.decodeAudioData(arrayBuffer);
        const audioData = audioBuffer.getChannelData(0);
        worker.postMessage({ type: 'transcribe', audio: audioData, noteId: noteId, duration: durationMs });
    } catch(e) {
        pendingTranscriptions = Math.max(0, pendingTranscriptions - 1);
        updateUIState();
        alert(`音声処理エラー: ${e.message || "デコードに失敗しました"}`);
        console.error(e);
    }
}

function startMediaRecorderSession() {
    if (!audioStream) return;
    mediaRecorder = new MediaRecorder(audioStream);
    audioChunks = [];
    
    const sessionStartTime = Date.now();
    mediaRecorder.ondataavailable = e => {
        if (e.data.size > 0) audioChunks.push(e.data);
    };
    
    const activeNoteId = currentNoteId; // closure capture
    mediaRecorder.onstop = () => {
        const durationMs = Date.now() - sessionStartTime;
        if (audioChunks.length > 0) {
            const blob = new Blob(audioChunks, { type: 'audio/webm' });
            processAudioChunks(blob, activeNoteId, durationMs);
        }
    };
    
    mediaRecorder.start();
    
    recordingTimer = setTimeout(() => {
        if (isRecording && mediaRecorder && mediaRecorder.state !== 'inactive') {
            mediaRecorder.stop();
            startMediaRecorderSession();
        }
    }, CHUNK_DURATION_MS);
}

function startRecording() {
    if (!isModelLoaded) {
        alert("AIモデルの準備が完了するまでお待ちください。");
        return;
    }

    if (!globalAudioContext) globalAudioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    if (globalAudioContext.state === 'suspended') globalAudioContext.resume();
    
    currentRecordingWrapper.classList.add('hidden');
    
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        audioStream = stream;
        isRecording = true;
        startMediaRecorderSession();
        
        if ("vibrate" in navigator) navigator.vibrate(50);
        updateUIState();
    }).catch(err => {
        console.error(err);
        statusText.textContent = "マイクへのアクセスが拒否されました。";
    });
}

function stopRecording() {
    isRecording = false;
    if (recordingTimer) {
        clearTimeout(recordingTimer);
        recordingTimer = null;
    }
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
    if (audioStream) {
        audioStream.getTracks().forEach(track => track.stop());
        audioStream = null;
    }
    if ("vibrate" in navigator) navigator.vibrate(50);
    updateUIState();
}

function updateUIState() {
    startBtn.disabled = isRecording || !isModelLoaded;
    stopBtn.disabled = !isRecording;
    darkModeBtn.disabled = !isRecording;
    
    let baseText = "待機中";
    if (isRecording) {
        baseText = "10分ごとに自動区切りで録音中...";
        if (!animationId) startVisualizer();
    } else {
        stopVisualizer();
    }

    if (pendingTranscriptions > 0) {
        const status = isRecording ? `録音中... (裏で${pendingTranscriptions}件を解析中)` : `解析中... (残り${pendingTranscriptions}件)`;
        statusText.textContent = status;
        darkStatusText.textContent = status;
    } else {
        statusText.textContent = baseText;
        darkStatusText.textContent = baseText;
    }
}

function startVisualizer() {
    if (!animationId) {
        drawWave();
    }
}

function stopVisualizer() {
    if (animationId) cancelAnimationFrame(animationId);
    animationId = null;

    // Draw flat line for standby state
    const drawFlatLine = (canvas, color) => {
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, canvas.height / 2);
        ctx.lineTo(canvas.width, canvas.height / 2);
        ctx.stroke();
    };
    if (visualizerCanvas && darkVisualizerCanvas) {
        drawFlatLine(visualizerCanvas, '#818CF8');
        drawFlatLine(darkVisualizerCanvas, '#555555');
    }
}

function drawWave() {
    animationId = requestAnimationFrame(drawWave);
    
    phase += 0.075; // Animation speed (ゆったりした動き)

    const drawLine = (canvas, color) => {
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        ctx.beginPath();
        
        const points = 50; 
        const sliceWidth = canvas.width / points;
        let x = 0;
        
        for (let i = 0; i <= points; i++) {
            // シミュレーションされた波形（マイクの競合を防ぐため計算で生成）
            let v = Math.sin(i * 0.2 + phase);
            v += (Math.random() * 0.4 - 0.2) * Math.sin(i * 1.5 - phase);
            
            const edgeFade = Math.sin(Math.PI * (i / points));
            v = v * edgeFade;

            const amplitude = v * 0.2; // 縦幅を半分に (元の0.4から0.2に変更)
            const y = (amplitude + 1.0) * canvas.height / 2;

            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            x += sliceWidth;
        }
        ctx.stroke();
    };

    const normalColor = isRecording ? '#EF4444' : '#818CF8';
    const darkColor = isRecording ? '#EF4444' : '#555555';

    drawLine(visualizerCanvas, normalColor);
    if (!darkOverlay.classList.contains('hidden')) {
        drawLine(darkVisualizerCanvas, darkColor);
    }
}

// Listeners for Editor Functions
startBtn.addEventListener('click', startRecording);
stopBtn.addEventListener('click', stopRecording);

copyBtn.addEventListener('click', async () => {
    try {
        const note = notes.find(n => n.id === currentNoteId);
        if(!note) return;
        const allText = note.files.map(f => f.text).join('\n\n');
        await navigator.clipboard.writeText(allText);
        const originalText = copyBtn.textContent;
        copyBtn.textContent = '全コピー完了！';
        setTimeout(() => { copyBtn.textContent = originalText; }, 2000);
    } catch (err) {
        console.error('Failed to copy text: ', err);
    }
});

downloadBtn.addEventListener('click', () => {
    const note = notes.find(n => n.id === currentNoteId);
    if(!note || note.files.length === 0) return;
    const allText = note.files.map((f, i) => `--- ファイル ${i+1} ---\n${f.text}`).join('\n\n');
    
    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`;
    const filename = (noteTitleInput.value || 'voice_note') + '_' + dateStr + '.txt';

    const blob = new Blob([allText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
});

shareBtn.addEventListener('click', async () => {
    const note = notes.find(n => n.id === currentNoteId);
    if(!note || note.files.length === 0) return;
    const allText = note.files.map(f => f.text).join('\n\n');
    
    if (navigator.share) {
        try {
            await navigator.share({
                title: noteTitleInput.value || '文字お越しデータ',
                text: allText
            });
        } catch (err) {
            console.log('Share error:', err);
        }
    } else {
        alert("お使いのブラウザは共有機能（Web Share API）をサポートしていません。");
    }
});

// App Logic: Dark Mode / Wake Lock
darkModeBtn.addEventListener('click', async () => {
    if (!isRecording) {
        alert("省電力モードは録音中のみ利用可能です。録音を開始してから再度お試しください。");
        return;
    }
    
    darkOverlay.classList.remove('hidden');
    if ('wakeLock' in navigator) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
        } catch (err) {
            console.error('Wake Lock error:', err);
        }
    }
});

exitDarkBtn.addEventListener('click', async () => {
    darkOverlay.classList.add('hidden');
    if (wakeLock !== null) {
        await wakeLock.release();
        wakeLock = null;
    }
});

document.addEventListener('visibilitychange', async () => {
    if (wakeLock !== null && document.visibilityState === 'visible' && !darkOverlay.classList.contains('hidden')) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
        } catch (err) {
            console.error('Wake Lock re-acquire error:', err);
        }
    }
});
