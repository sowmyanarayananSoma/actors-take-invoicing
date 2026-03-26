const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData:      ()       => ipcRenderer.invoke('load-data'),
  saveSettings:  (s)      => ipcRenderer.invoke('save-settings', s),
  getClients:    ()       => ipcRenderer.invoke('get-clients'),
  saveInvoice:   (data)   => ipcRenderer.invoke('save-invoice', data),
  generatePDF:   (args)   => ipcRenderer.invoke('generate-pdf', args),
  showPDF:       (p)      => ipcRenderer.invoke('show-pdf', p),
  showInFolder:  (p)      => ipcRenderer.invoke('show-in-folder', p),
  getInvoices:   ()       => ipcRenderer.invoke('get-invoices'),
  deleteInvoice: (id)     => ipcRenderer.invoke('delete-invoice', id),
  chooseFolder:  ()       => ipcRenderer.invoke('choose-folder'),
  getAuthStatus: ()       => ipcRenderer.invoke('get-auth-status'),
  startAuth:     ()       => ipcRenderer.invoke('start-auth'),
  revokeAuth:    ()       => ipcRenderer.invoke('revoke-auth'),
  sendEmail:     (args)   => ipcRenderer.invoke('send-email', args),
});
