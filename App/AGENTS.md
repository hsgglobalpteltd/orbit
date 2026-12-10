# Project 10: Worker Applications Portal v2 (`iB - HSG Global Apps`)
# Developer Rules & Design Guidelines

---

## 🚨 MANDATORY MOBILE UI RULES (STRICT & CRITICAL)

### 🚫 1. No Badge & No Icon Inside Badge Rule
* **STRICT PROHIBITION:**
  - NEVER render pill badges, status capsule chips, or badge tags with icons inside them (e.g. no `<span className="px-2 py-0.5 rounded-full ..."><Icon /> Active</span>` or `<span ...><AlertCircle /> 1 hr</span>`).
  - Use **clean, direct text labels** without decorative badge containers or embedded icons. Keep typography crisp, flat, and minimal.
  - Color-code the text directly (e.g. `text-emerald-600 font-bold text-xs` or `text-amber-700 font-bold text-xs`).

### 🚫 2. No Container-in-Container Rule (Strict Flat Mobile Architecture)
* **STRICT PROHIBITION:**
  - NEVER nest cards, boxes, or bordered card surfaces within other containers.
  - Because this is mobile phone web access, container-in-container nesting shrinks inner content and wastes precious screen width with layered padding and borders.
  - Use **flat, direct layouts**: single-layer hierarchy separated by hairline dividers (`divide-y divide-slate-100` or `border-b border-slate-200`) or clean vertical spacing (`gap-*`), allowing content to utilize the full available mobile screen width.

### 🔄 3. Persistent Fresh (Refresh) Button Rule
* The top-right refresh button in the global `Header` must **always be present on every page** (main portal hub and all sub-modules).
* Must provide interactive spinning visual feedback (`RotateCw` icon) and call the module's reload/sync logic or trigger a clean page refresh.

### 📱 4. Mobile Screen & Sticky Bottom Standards
* Action buttons must sit at the true bottom of the viewport with iOS safe area handling (`pb-[max(24px,calc(16px+env(safe-area-inset-bottom,0px)))]`).
* Full flex height expansion (`flex-1 min-h-full flex flex-col justify-between`) must be used so buttons never float awkwardly midway down the screen.

### 🚫 5. Git Deployment Control Rule
* DO NOT automatically stage, commit, or push files to Git under any circumstances upon completing features. Only push when explicitly requested by the user.
