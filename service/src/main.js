'use strict';

const fs = require('fs');
const path = require('path');
const Service = require('webos-service');
const { name, diagnostic } = require('./package.json');
const { register } = require('./service');

const page = path.join(__dirname, 'page');
register(new Service(name), {
  // webOS only installs a service whose name begins with the one of its app.
  owner: name.replace(/\.service$/, ''),
  diagnostic: diagnostic === true,
  page: fs.existsSync(page) ? page : undefined,
});
