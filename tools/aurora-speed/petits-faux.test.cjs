'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');

test('petits faux, passes in node', () => assert.equal(1 + 1, 2));
test('petits faux, falls in node', () => assert.equal(1 + 1, 3));
