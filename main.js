const WORKER_COUNT = navigator.hardwareConcurrency || 4;
const workers = [];
let workerIndex = 0;
let readyWorkers = 0;
let supportedExtensions = new Set();

const sysStatus = document.getElementById('sys-status');
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const encList = document.getElementById('enc-list');
const decList = document.getElementById('dec-list');
const downloadAllBtn = document.getElementById('btn-download-all');

const tabItems = document.querySelectorAll('.tab-item');
const tabIndicator = document.querySelector('.tab-indicator');
let activeTargetId = 'enc-list';

const batchState = {
    total: 0,
    success: 0,
    fail: 0,
    timer: null
};

function showToast(message, type = 'info', duration = 3000) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('hiding');
        toast.addEventListener('animationend', () => {
            if (toast.parentElement) {
                toast.parentElement.removeChild(toast);
            }
        });
    }, duration);
}

function updateIndicator() {
    const activeTab = document.querySelector('.tab-item.active');
    if (activeTab) {
        tabIndicator.style.width = `${activeTab.offsetWidth}px`;
        tabIndicator.style.left = `${activeTab.offsetLeft}px`;
    }
}

tabItems.forEach((tab) => {
    tab.addEventListener('click', () => {
        document.querySelector('.tab-item.active').classList.remove('active');
        tab.classList.remove('has-notification');
        tab.classList.add('active');
        
        activeTargetId = tab.getAttribute('data-target');
        updateIndicator();

        document.querySelector('.image-grid.active-view').classList.replace('active-view', 'hidden-view');
        document.getElementById(activeTargetId).classList.replace('hidden-view', 'active-view');
    });
});

window.addEventListener('resize', updateIndicator);
window.addEventListener('load', () => {
    updateIndicator(); 
    document.querySelector('.tab-item.active').click(); 
});

const formatDropdown = document.getElementById('format-dropdown');
const formatInput = document.getElementById('opt-format');
const formatOptions = document.querySelector('.dropdown-options');

formatInput.addEventListener('click', (e) => {
    e.stopPropagation();
    formatOptions.classList.toggle('show');
});

document.addEventListener('click', (e) => {
    if (!formatDropdown.contains(e.target)) {
        formatOptions.classList.remove('show');
    }
});

formatOptions.querySelectorAll('.option-item').forEach(item => {
    item.addEventListener('click', () => {
        formatInput.value = item.getAttribute('data-value');
        formatOptions.classList.remove('show');
    });
});

downloadAllBtn.addEventListener('click', async () => {
    const activeGrid = document.getElementById(activeTargetId);
    const links = activeGrid.querySelectorAll('a.download-btn');
    if (links.length === 0) {
        showToast('当前列表没有可下载的图片', 'error');
        return;
    }

    const zip = new JSZip();
    const folder = zip.folder("anti-seek-images");
    const originalText = downloadAllBtn.textContent;
    downloadAllBtn.textContent = "正在打包...";
    downloadAllBtn.disabled = true;

    try {
        const promises = Array.from(links).map(async (link) => {
            const url = link.href;
            let filename = link.download;
            
            let counter = 1;
            const originalName = filename;
            while (folder.file(filename)) {
                const dotIndex = originalName.lastIndexOf('.');
                const name = dotIndex !== -1 ? originalName.substring(0, dotIndex) : originalName;
                const ext = dotIndex !== -1 ? originalName.substring(dotIndex) : '';
                filename = `${name}_${counter}${ext}`;
                counter++;
            }

            const response = await fetch(url);
            const blob = await response.blob();
            folder.file(filename, blob);
        });

        await Promise.all(promises);
        
        const content = await zip.generateAsync({type: "blob"});
        const zipUrl = URL.createObjectURL(content);
        
        const a = document.createElement('a');
        a.href = zipUrl;
        a.download = `anti-seek-${activeTargetId === 'enc-list' ? 'enc' : 'dec'}-${Date.now()}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        
        showToast('已保存打包文件', 'success');
        setTimeout(() => URL.revokeObjectURL(zipUrl), 100);
    } catch (e) {
        console.error("Zip Error:", e);
        showToast('打包失败', 'error');
    } finally {
        downloadAllBtn.textContent = originalText;
        downloadAllBtn.disabled = false;
    }
});

function initWorkers() {
    for (let i = 0; i < WORKER_COUNT; i++) {
        const worker = new Worker('worker.js');
        worker.onmessage = handleWorkerMessage;
        workers.push(worker);
    }
}

function checkBatchCompletion() {
    if (batchState.total > 0 && (batchState.success + batchState.fail === batchState.total)) {
        showToast(`成功处理 ${batchState.success} 张图片，失败: ${batchState.fail}`, batchState.fail === 0 ? 'success' : 'info');
        batchState.total = 0;
        batchState.success = 0;
        batchState.fail = 0;
    }
}

function handleWorkerMessage(e) {
    const { type, data } = e.data;
    if (type === 'status') {
        sysStatus.textContent = data.message;
    } else if (type === 'ready') {
        readyWorkers++;
        if (data && data.extensions) {
            data.extensions.forEach(ext => supportedExtensions.add(ext));
        }
        if (readyWorkers === WORKER_COUNT) {
            sysStatus.textContent = `就绪 (核心: ${WORKER_COUNT})`;
            sysStatus.style.color = '#f97316';
        } else {
            sysStatus.textContent = `核心加载中... ${readyWorkers}/${WORKER_COUNT}`;
        }
    } else if (type === 'result') {
        renderResult(data);
        batchState.success++;
        checkBatchCompletion();
    } else if (type === 'error') {
        if (data.message !== 'InvalidImage') {
             console.error(data);
        }
        batchState.fail++;
        checkBatchCompletion();
    }
}

function renderResult(data) {
    const { filename, mode, blob, duration } = data;
    const url = URL.createObjectURL(blob);
    
    const card = document.createElement('div');
    card.className = 'img-card';
    
    const cleanMode = mode.split('(')[0];
    const isDecryptedOrFake = mode.startsWith('Decrypted') || mode.startsWith('Fake');
    
    card.innerHTML = `
        <div class="img-preview-box">
            <img src="${url}" title="${filename}">
            <div class="img-info">
                <div class="img-mode mode-${cleanMode}">${mode}</div>
                <div>${(blob.size / 1024).toFixed(1)} KB | ${duration}ms</div>
            </div>
        </div>
        <a href="${url}" download="${filename}" class="download-btn">下载</a>
    `;

    let targetGridId, targetTabAttr;
    
    if (isDecryptedOrFake) {
        targetGridId = 'dec-list';
        targetTabAttr = 'dec-list';
    } else {
        targetGridId = 'enc-list';
        targetTabAttr = 'enc-list';
    }

    const grid = document.getElementById(targetGridId);
    grid.insertBefore(card, grid.firstChild);

    if (activeTargetId !== targetTabAttr) {
        const tab = document.querySelector(`.tab-item[data-target="${targetTabAttr}"]`);
        if (tab) tab.classList.add('has-notification');
    }
}

function dispatchJob(file) {
    batchState.total++;
    const reader = new FileReader();
    reader.onload = (e) => {
        const arrayBuffer = e.target.result;
        const worker = workers[workerIndex];
        workerIndex = (workerIndex + 1) % WORKER_COUNT;
        
        const settings = {
            salt: document.getElementById('opt-salt').value,
            keyName: document.getElementById('opt-key').value,
            format: document.getElementById('opt-format').value.trim() || 'source',
            quality: parseInt(document.getElementById('opt-quality').value) || 90,
            lossless: document.getElementById('opt-lossless').checked
        };

        worker.postMessage({
            type: 'process',
            data: {
                fileData: new Uint8Array(arrayBuffer),
                filename: file.name,
                settings: settings
            }
        }, [arrayBuffer]); 
    };
    reader.readAsArrayBuffer(file);
}

async function processZipFile(file) {
    try {
        const zip = await JSZip.loadAsync(file);
        
        zip.forEach(async (relativePath, zipEntry) => {
            if (zipEntry.dir) return;
            
            const lowerName = zipEntry.name.toLowerCase();
            const dotIndex = lowerName.lastIndexOf('.');
            const ext = dotIndex !== -1 ? lowerName.substring(dotIndex) : '';
            
            if (supportedExtensions.has(ext) || supportedExtensions.size === 0) {
                const blob = await zipEntry.async('blob');
                const cleanName = relativePath.split('/').pop(); 
                const imageFile = new File([blob], cleanName, { type: blob.type });
                dispatchJob(imageFile);
            }
        });
    } catch (e) {
        console.error("Error unzipping:", e);
        showToast(`解压失败: ${file.name}`, 'error');
    }
}

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.style.background = '#fff7ed';
    dropZone.style.borderColor = '#f97316';
});
dropZone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dropZone.style.background = '#f9fafb';
    dropZone.style.borderColor = '#d1d5db';
});
dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.style.background = '#f9fafb';
    dropZone.style.borderColor = '#d1d5db';
    handleFiles(e.dataTransfer.files);
});
fileInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
    fileInput.value = ''; 
});

function handleFiles(files) {
    if (readyWorkers < WORKER_COUNT) {
        showToast('核心加载中，请稍候...', 'info');
        return;
    }
    
    if (batchState.total === 0) {
        batchState.success = 0;
        batchState.fail = 0;
    }
    
    Array.from(files).forEach(file => {
        if (file.name.toLowerCase().endsWith('.zip') || 
            file.type === 'application/zip' || 
            file.type === 'application/x-zip-compressed') {
            processZipFile(file);
        } else {
            dispatchJob(file);
        }
    });
}

initWorkers();