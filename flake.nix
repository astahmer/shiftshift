{
  description = "shiftshift — local-first capture utility (Electrobun + atproto spaces)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs = {
    self,
    nixpkgs,
  }: let
    systems = ["aarch64-darwin" "x86_64-darwin" "aarch64-linux" "x86_64-linux"];
    eachSystem = nixpkgs.lib.genAttrs systems;

    # Hutch is the Electrobun build/workspace CLI (not in nixpkgs). We pin the
    # hutch build paired with the Electrobun release the repo targets
    # (hutch.config.ts → electrobun.version = "2.0.1" ↔ hutch 0.24.3).
    # Hutch manages its own runtime toolchain (cottontail, electrobun cores)
    # under ~/.hutch — analogous to fnm, intentionally not Nix-managed.
    electrobunVersion = "2.0.1";
    hutchVersion = "0.24.3";
    hutchSrc = {
      aarch64-darwin = {
        platform = "macos-arm64";
        hash = "sha256-biOq2j7HYwQh77Gj5SMAfJYRrA85DrO/GgAEeWqKZfU=";
      };
      x86_64-darwin = {
        platform = "macos-arm64"; # upstream ships no x64 macos asset
        hash = "sha256-biOq2j7HYwQh77Gj5SMAfJYRrA85DrO/GgAEeWqKZfU=";
      };
      aarch64-linux = {
        platform = "linux-arm64";
        hash = "sha256-mDU7SdYl0CRtVDe9AhHqaSiZgG62LgS+6aPHvVLcaU4=";
      };
      x86_64-linux = {
        platform = "linux-x64";
        hash = "sha256-yVFXmkZlIcLBfEq27gjJyIk7O+jPsuN7vxh7cPGuPEs=";
      };
    };
    hutchFor = pkgs: system:
      pkgs.stdenv.mkDerivation {
        pname = "hutch";
        version = hutchVersion;
        src = pkgs.fetchurl {
          url = "https://github.com/blackboardsh/electrobun/releases/download/v${electrobunVersion}/electrobun-hutch-${hutchSrc.${system}.platform}.tar.gz";
          inherit (hutchSrc.${system}) hash;
        };
        sourceRoot = "hutch-v${hutchVersion}-${hutchSrc.${system}.platform}";
        installPhase = ''
          mkdir -p $out/bin
          cp bin/hutch bin/hutch-engine $out/bin/
        '';
        meta.mainProgram = "hutch";
      };
  in {
    devShells = eachSystem (
      system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in {
          default = pkgs.mkShellNoCC {
            packages = [
              (hutchFor pkgs system)
              pkgs.bun # cottontail-compatible runtime for tests/scripts
              pkgs.nodejs_24 # tsc & friends via npx when needed
            ];
            shellHook = ''
              export ELECTROBUN_VERSION="${electrobunVersion}"
            '';
          };
        }
    );
  };
}
