export default {
    displayName: 'shared-firebase-backup',
    preset: '../../../jest.preset.js',
    testEnvironment: 'node',
    // scrypt and the hashes of the phone are ESM, this project is CJS.
    transformIgnorePatterns: [
        'node_modules/(?!@noble/hashes/|\\.pnpm/@noble\\+hashes@)',
    ],
    transform: {
        '^.+\\.[tj]s$': [
            'ts-jest',
            { tsconfig: '<rootDir>/tsconfig.spec.json' },
        ],
    },
    moduleFileExtensions: ['ts', 'js'],
    coverageDirectory: '../../../coverage/libs/shared/firebase-backup',
};
