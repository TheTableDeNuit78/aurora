'use strict';
/*
 * Startup code hints: tells V8 which functions the launch calls, so it compiles
 * them on its background thread while each file loads, instead of one by one on
 * the page's thread at their first call.
 *
 * V8 reads the list from a comment before the code (v8/src/parsing/scanner.cc,
 * ProcessPerFunctionCompileHints), one base64 VLQ per function, as in a source map:
 *   //# functionsCalledOnLoad=<first gap><next gap>…
 * The first gap counts from the line break that ends the comment, each next one
 * from the function before, in UTF-16 units and in the order of the file. A
 * function's position is the « ( » of its parameters, or the lone parameter of an
 * arrow. One wrong character empties the whole list without an error.
 *
 * The minifier renames variables at every build, so a function is known by a
 * fingerprint: short names become « $ », properties and texts stay, a nested
 * function becomes « ƒ », and the fingerprint of the function around it is added.
 */
const { createHash } = require('node:crypto');
const ts = require('typescript');

const K = ts.SyntaxKind;
const PREFIX = '//# functionsCalledOnLoad=';
const BASE64 =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const FUNCTIONS = new Set([
    K.FunctionDeclaration,
    K.FunctionExpression,
    K.ArrowFunction,
    K.MethodDeclaration,
    K.Constructor,
    K.GetAccessor,
    K.SetAccessor,
]);
/** The hashes esbuild puts in a file name change at every build. */
const HASHED_NAME = /\b(chunk|main|polyfills|worker)-[\w-]{8}\.js/g;

/** A name the minifier never changes: a property, not a variable. */
function isStableName(node) {
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
    if (ts.isShorthandPropertyAssignment(parent)) return true;
    if (ts.isBindingElement(parent)) return parent.propertyName === node;
    return (
        (ts.isPropertyAssignment(parent) ||
            ts.isMethodDeclaration(parent) ||
            ts.isGetAccessor(parent) ||
            ts.isSetAccessor(parent) ||
            ts.isPropertyDeclaration(parent)) &&
        parent.name === node
    );
}

/** Where V8 looks for a function in its list. */
function hintPosition(node, children, file) {
    const open = children.find((child) => child.kind === K.OpenParenToken);
    return (open ?? node.parameters[0]).getStart(file);
}

/**
 * Every function of a built file, in the order of their positions.
 * @returns {{start: number, end: number, position: number, fingerprint: string}[]}
 */
function listFunctions(code) {
    const file = ts.createSourceFile(
        'built.js',
        code,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.JS
    );
    const found = [];
    const visit = (node, owner) => {
        const children = node.getChildren(file);
        let current = owner;
        if (FUNCTIONS.has(node.kind) && node.body) {
            owner.tokens.push('ƒ');
            current = { tokens: [K[node.kind]], owner };
            found.push({
                start: node.getStart(file),
                end: node.end,
                position: hintPosition(node, children, file),
                block: current,
            });
        }
        if (children.length > 0) {
            for (const child of children) visit(child, current);
            return;
        }
        const text = node.getText(file);
        if (!text) return;
        if (node.kind === K.Identifier)
            current.tokens.push(isStableName(node) ? text : '$');
        else if (node.kind === K.PrivateIdentifier) current.tokens.push('#');
        else current.tokens.push(text.replace(HASHED_NAME, '$1.js'));
    };
    visit(file, { tokens: [], owner: null });
    const textOf = (block) => {
        if (!block.owner) return '';
        block.text ??= block.tokens.join(' ');
        return block.text;
    };
    return found
        .map(({ block, ...rest }) => ({
            ...rest,
            fingerprint: createHash('sha256')
                .update(`${textOf(block)}|${textOf(block.owner)}`)
                .digest('base64url')
                .slice(0, 10),
        }))
        .sort((a, b) => a.position - b.position);
}

function encodeVlq(value) {
    let rest = value < 0 ? (-value << 1) | 1 : value << 1;
    let text = '';
    do {
        const digit = rest & 31;
        rest >>>= 5;
        text += BASE64[rest > 0 ? digit | 32 : digit];
    } while (rest > 0);
    return text;
}

/** The comment line for functions at these positions of the code that follows it. */
function hintLine(positions) {
    let last = -1; // the line break, one character before the code
    let list = '';
    for (const position of positions) {
        list += encodeVlq(position - last);
        last = position;
    }
    return `${PREFIX}${list}\n`;
}

/** The code as the build wrote it. */
function removeHints(code) {
    return code.startsWith(PREFIX) ? code.slice(code.indexOf('\n') + 1) : code;
}

/**
 * The same code with its list first; unchanged when it holds none of these functions.
 * @param {string} code
 * @param {Set<string>} fingerprints the functions the launch calls
 * @returns {{code: string, matched: string[]}}
 */
function addHints(code, fingerprints) {
    const built = removeHints(code);
    const called = listFunctions(built).filter((fn) =>
        fingerprints.has(fn.fingerprint)
    );
    if (called.length === 0) return { code: built, matched: [] };
    return {
        code: hintLine(called.map((fn) => fn.position)) + built,
        matched: called.map((fn) => fn.fingerprint),
    };
}

module.exports = { PREFIX, addHints, hintLine, listFunctions, removeHints };
