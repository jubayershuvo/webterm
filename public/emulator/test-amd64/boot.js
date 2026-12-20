import initQemu from "./qemu-system-x86_64.js";

window.startWebTermQemu = async (moduleConfig) => {
  return await initQemu(moduleConfig);
};
