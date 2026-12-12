import { ipcRenderer } from 'electron';

// A deliberately narrow observer. No API is exposed to page JavaScript.
// The only payload is sent to the main process after a form submit, where a
// native confirmation and HTTPS/origin checks are required before saving.
let lastCandidateAt = 0;

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const visible = (field: HTMLInputElement) =>
    field.getClientRects().length > 0 && !field.disabled && field.type !== 'hidden';
  const passwords = [...form.querySelectorAll<HTMLInputElement>('input[type="password"]')]
    .filter((field) => visible(field) && field.value.length > 0);
  const currentPassword = passwords.filter((field) => field.autocomplete === 'current-password');
  const newPasswords = passwords.filter((field) => field.autocomplete === 'new-password');
  let passwordField: HTMLInputElement | undefined;
  if (currentPassword.length === 1) passwordField = currentPassword[0];
  else if (newPasswords.length > 0 && newPasswords.every((field) => field.value === newPasswords[0].value)) passwordField = newPasswords[0];
  else if (passwords.length === 1) passwordField = passwords[0];
  if (!passwordField) return;

  const identityFields = [...form.querySelectorAll<HTMLInputElement>(
    'input[autocomplete="username"],input[type="email"],input[type="text"],input[type="tel"]',
  )].filter((field) => visible(field) && field.value.trim().length > 0);
  const identity = identityFields.find((field) => field.autocomplete === 'username')
    ?? identityFields.find((field) => field.type === 'email')
    ?? identityFields[0];
  if (!identity || Date.now() - lastCandidateAt < 1200) return;
  lastCandidateAt = Date.now();
  ipcRenderer.send('bagini:credential-candidate', {
    username: identity.value.slice(0, 1024),
    password: passwordField.value.slice(0, 4096),
  });
}, true);
