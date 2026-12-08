module.exports = {
  env: {
    es2022: true,
    node: true,
    "jest/globals": true,
  },
  plugins: ["jest"],
  extends: ["eslint:recommended", "prettier"],
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
  },
  rules: {},
  overrides: [
    {
      files: [".eslintrc.cjs"],
      parserOptions: { sourceType: "script" },
      env: { commonjs: true },
    },
  ],
};
