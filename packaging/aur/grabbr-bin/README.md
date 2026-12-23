# `grabbr-bin` (AUR)

Packaging files for the `grabbr-bin` AUR package, which repackages the official Linux `.deb` release artifacts for `x86_64` and `aarch64`.

## First-time AUR setup

1. Create an account at https://aur.archlinux.org and add an SSH public key in your account settings.
2. Push the initial package files:

   ```bash
   git clone ssh://aur@aur.archlinux.org/grabbr-bin.git /tmp/grabbr-bin
   cp packaging/aur/grabbr-bin/{PKGBUILD,.SRCINFO,LICENSE} /tmp/grabbr-bin/
   cd /tmp/grabbr-bin
   git add PKGBUILD .SRCINFO LICENSE
   git commit -m "feat: initial import grabbr-bin 0.5.1"
   git push -u origin master
   ```

3. For automated updates when a GitHub Release is published (`.github/workflows/aur.yml`), add the following repository secrets in GitHub:
   - `AUR_SSH_PRIVATE_KEY`: private SSH key registered with your AUR account
   - `AUR_GIT_USERNAME` (optional): commit author name (defaults to `Dhruv Jangid`)
   - `AUR_GIT_EMAIL` (optional): commit author email (defaults to `dhrvjgd@users.noreply.github.com`)

## Manual local build & test

```bash
cd packaging/aur/grabbr-bin
makepkg --printsrcinfo > .SRCINFO
makepkg -s
```
