import ts from "typescript-eslint";
export default [
  { ignores: ["**/dist/**", "**/public/**"] },
  ...ts.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
];
