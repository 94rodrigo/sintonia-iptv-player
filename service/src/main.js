'use strict';

const Service = require('webos-service');
const { name, diagnostic } = require('./package.json');
const { register } = require('./service');

register(new Service(name), { diagnostic: diagnostic === true });
