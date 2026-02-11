'use strict';

const chalk = require('chalk');
const { join } = require('path');
const { rename, readdir, rm, readFile, writeFile } = require('fs/promises');
const prompts = require('prompts');
const replace = require('replace');
const sh = require('spawn-please');

const TEMPLATE_STR = 'ocboilerplate';
const REMOTE_REPO = `git@ssh.dev.azure.com:v3/guestlinelabs/Search/${TEMPLATE_STR}`;

const removePath = (targetPath) => rm(targetPath, { recursive: true, force: true });

const noop = () => {};
const emptyLogger = {
  log: noop,
  info: noop,
  warn: noop,
  error: noop
};

async function hasSshAccess(remote) {
  try {
    const res = await sh(`git ls-remote ${remote}`);
    return res.code === 0;
  } catch {
    return false;
  }
}

function isRemoteSsh(remote) {
  return remote.includes('git@ssh');
}

async function cleanPackageJson(pkgPath) {
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
  pkg.description = '';
  pkg.author = '';

  await writeFile(pkgPath, JSON.stringify(pkg, null, 2));
}

async function promptTemplateDirectory(rootPath, logger) {
  const rootEntries = await readdir(rootPath, { withFileTypes: true });
  const directories = rootEntries
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name)
    .filter((name) => name !== '.git');

  if (directories.length === 0) {
    throw new Error('No template directories found in the repository root.');
  }

  if (directories.length === 1) {
    return directories[0];
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const defaultDir = directories.find((dir) => dir === 'default');
    if (!defaultDir) {
      throw new Error('No TTY detected and no "default" template directory exists.');
    }
    logger.warn('No TTY detected. Defaulting to the "default" template directory.');
    return defaultDir;
  }

  const defaultIndex = directories.indexOf('default');
  const response = await prompts(
    {
      type: 'select',
      name: 'template',
      message: 'Select a template directory',
      initial: defaultIndex >= 0 ? defaultIndex : 0,
      choices: directories.map((dir) => ({
        title: dir,
        value: dir
      }))
    },
    {
      onCancel: () => {
        throw new Error('Template selection cancelled.');
      }
    }
  );

  if (!response.template) {
    throw new Error('Template selection cancelled.');
  }

  return response.template;
}

async function replaceRootWithTemplateContents(rootPath, selectedDirName) {
  const rootEntries = await readdir(rootPath, { withFileTypes: true });

  for (const entry of rootEntries) {
    if (entry.name === selectedDirName) {
      continue;
    }
    await removePath(join(rootPath, entry.name));
  }

  const selectedPath = join(rootPath, selectedDirName);
  const selectedEntries = await readdir(selectedPath, { withFileTypes: true });

  for (const entry of selectedEntries) {
    await rename(join(selectedPath, entry.name), join(rootPath, entry.name));
  }

  await removePath(selectedPath);
}

module.exports = async function createOc({
  componentName,
  remoteOriginOfRepo = REMOTE_REPO,
  branch = 'main',
  logger = emptyLogger,
  cwd = process.cwd()
}) {
  if (!componentName && typeof componentName !== 'string') {
    throw new Error('Invalid OC name');
  }
  logger.log('');

  if (isRemoteSsh(remoteOriginOfRepo)) {
    if (!(await hasSshAccess(remoteOriginOfRepo))) {
      logger.warn(
        chalk.yellow("It seems you don't have access to the remote repository of the template.")
      );
      logger.warn(chalk.yellow('Maybe you forgot to add your SSH keys to the repository?'));
      logger.log('');
      logger.warn(
        `${chalk.bold(
          'Information here'
        )}: https://git-scm.com/book/en/v2/Git-on-the-Server-Generating-Your-SSH-Public-Key`
      );
    }
  }

  const componentPath = join(cwd, componentName);

  logger.log(`Creating a new OC in ${chalk.green(componentPath)}`);
  await sh('git', ['clone', remoteOriginOfRepo, '-b', branch, '--single-branch', '--depth', '1'], {
    cwd
  });

  const templateRoot = join(cwd, TEMPLATE_STR);
  const selectedTemplateDir = await promptTemplateDirectory(templateRoot, logger);
  await replaceRootWithTemplateContents(templateRoot, selectedTemplateDir);

  logger.log('Renaming folders and files from the template.');
  await cleanPackageJson(join(cwd, TEMPLATE_STR, 'OpenComponents', TEMPLATE_STR, 'package.json'));
  await rename(join(cwd, TEMPLATE_STR), componentPath);
  await removePath(join(componentPath, '.git'));
  await removePath(join(componentPath, 'templates'));

  await renameFilesAndFolders(componentPath, componentName);

  replace({
    regex: TEMPLATE_STR,
    replacement: componentName,
    paths: [componentPath],
    recursive: true,
    silent: true
  });

  logger.log('');
  logger.log(`All done! OC created at ${componentPath}`);
  logger.log('');
  logger.log(
    `Don't forget to ${chalk.cyan(
      'npm ci'
    )} from both the OpenComponents and the OpenComponents/${componentName} folders.`
  );
  logger.log(`You will probably also want to ${chalk.cyan('git init')}.`);
  logger.log('');
  logger.log(
    chalk.yellow('Check out the README for important information about your chosen template.')
  );
  logger.log('');
  logger.log(
    `The project should be started by typing ${chalk.cyan(
      'npm start'
    )} from the OpenComponents folder`
  );
  logger.log('');
  logger.log('Have fun!');
  logger.log('');
};

const renameFilesAndFolders = async (dirPath, componentName) => {
  const paths = await readdir(dirPath, { withFileTypes: true });

  const dirs = [];

  for (const dirent of paths) {
    const currentPath = join(dirPath, dirent.name);
    let newPath = null;

    if (dirent.name.includes(TEMPLATE_STR)) {
      newPath = currentPath.replace(TEMPLATE_STR, componentName);
      await rename(currentPath, newPath);
    }

    if (dirent.isDirectory()) {
      dirs.push(renameFilesAndFolders(newPath ?? currentPath, componentName));
    }
  }

  return Promise.all(dirs);
};
