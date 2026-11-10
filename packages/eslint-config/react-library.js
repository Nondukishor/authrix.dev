import reactHooks from "eslint-plugin-react-hooks";
import { base } from "./base.js";

/** Rules for shared React component packages. */
export const reactLibrary = [
  ...base,
  reactHooks.configs.flat["recommended-latest"] ?? reactHooks.configs["recommended-latest"],
];

export default reactLibrary;
