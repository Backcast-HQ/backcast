# @backcast/plugins

## 0.24.0

### Patch Changes

- Updated dependencies [649e5c1]
- Updated dependencies [43c7476]
  - @backcast/plugin-api@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [4a5b411]
- Updated dependencies [2d78388]
- Updated dependencies [0c65fc2]
- Updated dependencies [ae6da7b]
- Updated dependencies [d12d462]
- Updated dependencies [5e1ab64]
- Updated dependencies [358afe5]
- Updated dependencies [796f1cf]
- Updated dependencies [bee1252]
- Updated dependencies [e2dad9c]
- Updated dependencies [98c3da3]
- Updated dependencies [e375ad7]
- Updated dependencies [085fdbf]
- Updated dependencies [e3bccf7]
- Updated dependencies [cd3c8cb]
- Updated dependencies [26ae5ec]
  - @backcast/plugin-api@0.23.0

## 0.22.0

### Patch Changes

- @backcast/plugin-api@0.22.0

## 0.21.0

### Patch Changes

- @backcast/plugin-api@0.21.0

## 0.20.0

### Patch Changes

- @backcast/plugin-api@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [1b85b5b]
- Updated dependencies [44c3fd2]
  - @backcast/plugin-api@0.19.0

## 0.18.0

### Patch Changes

- @backcast/plugin-api@0.18.0

## 0.17.0

### Patch Changes

- @backcast/plugin-api@0.17.0

## 0.16.0

### Patch Changes

- @backcast/plugin-api@0.16.0

## 0.15.0

### Patch Changes

- @backcast/plugin-api@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [406d3f1]
- Updated dependencies [73372ad]
- Updated dependencies [ffb330a]
- Updated dependencies [b62c06b]
  - @backcast/plugin-api@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [3781002]
- Updated dependencies [d57c9a2]
- Updated dependencies [d75bee8]
  - @backcast/plugin-api@0.13.0

## 0.12.0

### Patch Changes

- @backcast/plugin-api@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [df4016b]
- Updated dependencies [03a030b]
- Updated dependencies [943f60d]
- Updated dependencies [bbdd92e]
  - @backcast/plugin-api@0.11.0

## 0.10.0

### Patch Changes

- @backcast/plugin-api@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
  - @backcast/plugin-api@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [f465b38]
  - @backcast/plugin-api@0.8.0

## 0.7.0

### Patch Changes

- @backcast/plugin-api@0.7.0

## 0.6.0

### Minor Changes

- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.

### Patch Changes

- Updated dependencies [4927ea3]
  - @backcast/plugin-api@0.6.0
