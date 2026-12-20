export type Architecture = "amd64" | "arm64";

export const ARCHITECTURES: readonly Architecture[] = ["amd64", "arm64"];

export function isArchitecture(value: string): value is Architecture {
  return (ARCHITECTURES as readonly string[]).includes(value);
}

export interface EnvironmentConfig {
  readonly id: Architecture;
  readonly name: string;
  readonly architecture: string;
  readonly cpu: string;
  readonly memory: string;
  readonly disk: string;
  readonly kernel: string;
  /** Directory + entry script of the compiled QEMU WebAssembly runtime. */
  readonly runtime: { readonly base: string; readonly script: string };
  /** Firmware files that must be present in /pack (QEMU `-L /pack/`). */
  readonly firmware: { readonly base: string; readonly files: readonly string[] };
  readonly qemuArguments: readonly string[];
}

const KERNEL_PATH = "/disk/kernel";
const INITRD_PATH = "/disk/initrd";
const DISK_PATH = "/disk/debian.img";

const COMMON_ARGS = [
  "-nographic",
  "-m",
  "512M",
  "-accel",
  "tcg,tb-size=500",
  "-nic",
  "none",
  "-drive",
  // locking=off: Emscripten has no fcntl advisory locks for OPFS-backed files.
  `if=virtio,format=raw,cache=writeback,file=${DISK_PATH},file.locking=off`,
  "-kernel",
  KERNEL_PATH,
  "-initrd",
  INITRD_PATH,
] as const;

export const ENVIRONMENTS: Readonly<Record<Architecture, EnvironmentConfig>> = {
  amd64: {
    id: "amd64",
    name: "Debian AMD64",
    architecture: "x86_64",
    cpu: "QEMU x86_64",
    memory: "512 MB",
    disk: "Persistent (OPFS)",
    kernel: "6.12.122",
    runtime: { base: "/emulator/amd64", script: "qemu-system-x86_64.js" },
    firmware: {
      base: "/emulator/firmware/x86",
      files: [
        "bios-256k.bin",
        "vgabios-stdvga.bin",
        "kvmvapic.bin",
        "linuxboot_dma.bin",
        "efi-virtio.rom",
      ],
    },
    qemuArguments: [
      ...COMMON_ARGS,
      "-L",
      "/pack/",
      "-append",
      "earlyprintk=ttyS0,115200n8 console=ttyS0,115200n8 root=/dev/vda rw rootwait",
    ],
  },
  arm64: {
    id: "arm64",
    name: "Debian ARM64",
    architecture: "aarch64",
    cpu: "QEMU AArch64",
    memory: "512 MB",
    disk: "Persistent (OPFS)",
    kernel: "6.12.122",
    runtime: { base: "/emulator/arm64", script: "qemu-system-aarch64.js" },
    firmware: { base: "", files: [] },
    qemuArguments: [
      "-M",
      "virt",
      "-cpu",
      "cortex-a57",
      ...COMMON_ARGS,
      "-append",
      "console=ttyAMA0 root=/dev/vda rw rootwait",
    ],
  },
};

/** Files expected inside debian-*.zip, and where the guest sees them. */
export const PACKAGE_FILES = [
  {
    key: "disk",
    opfsName: "debian.img",
    guestPath: DISK_PATH,
    readOnly: false,
    matches: ["debian.img", "disk.img", "rootfs.img"],
  },
  {
    key: "kernel",
    opfsName: "kernel",
    guestPath: KERNEL_PATH,
    readOnly: true,
    matches: ["kernel", "vmlinuz", "bzimage", "image"],
  },
  {
    key: "initrd",
    opfsName: "initrd",
    guestPath: INITRD_PATH,
    readOnly: true,
    matches: ["initrd", "initrd.img", "initramfs", "initramfs.img"],
  },
] as const;

export type PackageFile = (typeof PACKAGE_FILES)[number];
