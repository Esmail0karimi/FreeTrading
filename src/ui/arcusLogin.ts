import { h, openModal, toast } from './dom';
import { arcusSignIn, arcusSignUp } from './firebase';

/** Sign-in modal: the user logs into their Arcus account so alerts route to their phone. */
export function openArcusLoginModal(onChange: () => void) {
  const email = h('input', { type: 'email', class: 'form-input', placeholder: 'you@example.com', autocomplete: 'email' }) as HTMLInputElement;
  const pass = h('input', { type: 'password', class: 'form-input', placeholder: 'Password', autocomplete: 'current-password' }) as HTMLInputElement;
  let busy = false;
  const run = async (sign: boolean) => {
    if (busy) return;
    if (!email.value.trim() || !pass.value) {
      toast('Enter email and password');
      return;
    }
    busy = true;
    try {
      const fn = sign ? arcusSignUp : arcusSignIn;
      await fn(email.value, pass.value);
      toast(sign ? 'Account created — syncing alerts to Arcus' : 'Signed in — syncing alerts to Arcus');
      m.close();
      onChange();
    } catch (e: any) {
      toast('Sign in failed: ' + (e?.longMessage || e?.message || 'error'), 4000);
    } finally {
      busy = false;
    }
  };
  const footer = h('div', { class: 'modal-foot' },
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
    h('button', { class: 'btn', onclick: () => void run(true) }, 'Create account'),
    h('button', { class: 'btn primary', onclick: () => void run(false) }, 'Sign in'),
  );
  const body = h('div', { class: 'form' },
    h('div', { class: 'form-section' }, 'Arcus account'),
    h('label', { class: 'form-row' }, h('span', {}, 'Email'), email),
    h('label', { class: 'form-row' }, h('span', {}, 'Password'), pass),
    h('div', { class: 'ind-hint' }, 'Use the same account as your Arcus Alert app. Your FreeTrading alerts are then checked 24/7 and pushed to your phone through the Arcus app.'),
  );
  const m = openModal('Phone alerts · Arcus app', body, { width: 420, footer });
  setTimeout(() => email.focus());
}
