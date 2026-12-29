import { createRoot } from "react-dom/client";
import App from "./App";
import { NativeVaultLaunch } from "./components/vault-launch/NativeVaultLaunch";
import "./styles/fonts.css";
import "./index.css";
import "./styles/collector-theme.css";

import { selectPreviewRole } from './dev/acceptance';
if (import.meta.env.PHONE_PREVIEW) selectPreviewRole();

// Isolated development studio; eliminated from the published build.
if (import.meta.env.PHONE_PREVIEW && window.location.pathname === '/__dev/card-navigation') {
  import('./dev/card-navigation-harness').then(({ CardPreview }) => createRoot(document.getElementById('root')!).render(<CardPreview/>));
} else if (import.meta.env.PHONE_PREVIEW && window.location.pathname === '/__dev/billing') {
  import('./dev/billing-harness').then(({ BillingPreview }) => createRoot(document.getElementById('root')!).render(<BillingPreview/>));
} else if (import.meta.env.DEV && window.location.pathname === '/__dev/vault') {
  import('./components/vault-launch/VaultPreview').then(({ default: VaultPreview }) => {
    createRoot(document.getElementById("root")!).render(<VaultPreview />);
  });
} else if (import.meta.env.DEV && window.location.pathname === '/__dev/dashboard') {
  import('./dev/dashboard-harness').then(({ mountDashboardPreview }) => mountDashboardPreview());
} else if (import.meta.env.DEV && window.location.pathname.startsWith('/__dev/profile')) {
  import('./dev/profile-harness').then(({ mountProfilePreview }) => mountProfilePreview());
} else if (import.meta.env.DEV && window.location.pathname === '/__dev/wishlist-share') {
  import('./dev/wishlist-share-harness').then(({ mountWishlistSharePreview }) => mountWishlistSharePreview());
} else {
  // Stable root sibling: auth providers, route switches and redirects cannot
  // unmount the launch sequence before its black-to-app handoff completes.
  createRoot(document.getElementById("root")!).render(<><NativeVaultLaunch /><App /></>);
}
