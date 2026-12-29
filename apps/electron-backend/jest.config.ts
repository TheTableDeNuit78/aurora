export default {
    displayName: 'electron-backend',
    preset: '../../jest.preset.js',
    testEnvironment: 'node',
    // The backup is read back with the phone's code: its hashes are ESM.
    transformIgnorePatterns: [
        'node_modules/(?!@noble/hashes/|\\.pnpm/@noble\\+hashes@)',
    ],
    transform: {
        '^.+\\.[tj]s$': [
            'ts-jest',
            { tsconfig: '<rootDir>/tsconfig.spec.json' },
        ],
    },
    moduleFileExtensions: ['ts', 'js', 'html'],
    coverageDirectory: '../../coverage/apps/electron-backend',
};
