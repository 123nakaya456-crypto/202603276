import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.1';

// Disable local models
env.allowLocalModels = false;
env.useBrowserCache = true;

class PipelineSingleton {
    static task = 'automatic-speech-recognition';
    static model = 'Xenova/whisper-tiny';
    static instance = null;

    static async getInstance(progress_callback = null) {
        if (this.instance === null) {
            this.instance = pipeline(this.task, this.model, { progress_callback });
        }
        return this.instance;
    }
}

self.addEventListener('message', async (event) => {
    if (event.data.type === 'load') {
        try {
            const transcriber = await PipelineSingleton.getInstance(x => {
                self.postMessage({ type: 'progress', data: x });
            });
            self.postMessage({ type: 'loaded' });
        } catch (e) {
            self.postMessage({ type: 'error', error: e.message });
        }
    } else if (event.data.type === 'transcribe') {
        try {
            const transcriber = await PipelineSingleton.getInstance();
            const audioData = event.data.audio;
            const result = await transcriber(audioData, {
                language: 'japanese',
                task: 'transcribe',
                chunk_length_s: 30,
                stride_length_s: 5,
            });
            self.postMessage({ 
                type: 'result', 
                text: result.text,
                noteId: event.data.noteId,
                duration: event.data.duration
            });
        } catch (e) {
            self.postMessage({ type: 'error', error: e.message });
        }
    }
});
