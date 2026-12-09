# @backcast/auth

## 0.3.0

### Minor Changes

- 11f5b5d: Add sign-in and sign-up pages (email and password, on Better Auth) and a session guard for the app. Signed-out visitors to any app page go to sign-in and come back to the page they asked for. The first account sets up the install; after that, sign-up explains that it's by invitation. The menu shows who is signed in and has a sign-out button. `createAuth` takes `plugins` (the web app passes Better Auth's `nextCookies` so server actions set the session cookie), and `@backcast/ui` gains `Input`, `Field` and `Alert`.

### Patch Changes

- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [37f18af]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [b971654]
  - @backcast/db@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [b15c921]
- Updated dependencies [260fdc5]
  - @backcast/db@0.2.0

## 0.1.0

### Minor Changes

- c400222: Sign-in with email and password through Better Auth. The first person on an install can sign up; later people join by invitation. Self-hosters must set BACKCAST_AUTH_SECRET (see docker/.env.example).

### Patch Changes

- Updated dependencies [c400222]
- Updated dependencies [0cdb166]
- Updated dependencies [8f31b71]
- Updated dependencies [966e7f8]
- Updated dependencies [4535c7e]
  - @backcast/db@0.1.0
