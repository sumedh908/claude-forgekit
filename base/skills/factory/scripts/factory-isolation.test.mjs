import { after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { at, exists, factory, fails, newJob, projectTest, put, read, useTemplate } from './fixture.test.mjs';

const CONTAINER_FILE = '.devcontainer/devcontainer.json';

useTemplate();

// These tests change the environment, so they run one after the other
describe('isolation', () => {
  const original = process.env.FORGEKIT_CONTAINER;
  beforeEach(() => {
    delete process.env.FORGEKIT_CONTAINER;
  });
  after(() => {
    delete process.env.FORGEKIT_CONTAINER;
    if (original) process.env.FORGEKIT_CONTAINER = original;
  });

  projectTest('works on this machine without a container file unless a container was chosen', async () => {
    await newJob('Default');
    const { devcontainer } = await factory('configure', '--isolation', 'none');
    await newJob('Chosen');

    assert.equal(devcontainer, undefined);
    assert.equal(await exists(at('.devcontainer')), false);
  });

  projectTest('adds the container file and then starts jobs only inside the container', async () => {
    const id = await newJob('Earlier');
    const { devcontainer } = await factory('configure', '--isolation', 'container');

    assert.equal(devcontainer.isCreated, true);
    assert.match(await read(at(CONTAINER_FILE)), /FORGEKIT_CONTAINER/);
    await fails(factory('new', '--title', 'Outside', '--kind', 'bug'), /this session is outside it/);
    await fails(factory('claim', id), /this session is outside it/);
    assert.equal((await factory('list')).jobs.length, 1);

    process.env.FORGEKIT_CONTAINER = '1';
    assert.equal((await factory('claim', id)).next, 'spec');
  });

  projectTest('returns to this machine when the person changes the setting back', async () => {
    await factory('configure', '--isolation', 'container');
    await factory('configure', '--isolation', 'none');

    assert.ok(await newJob('Back'));
  });

  projectTest('never changes a dev container that the project already has', async () => {
    await put(at(CONTAINER_FILE), '{"name":"mine"}');

    const { devcontainer } = await factory('configure', '--isolation', 'container');

    assert.equal(devcontainer.isCreated, false);
    assert.equal(await read(at(CONTAINER_FILE)), '{"name":"mine"}');
  });

  projectTest('refuses an answer that it does not know', () =>
    fails(factory('configure', '--isolation', 'vm'), /none\|container/));
});
