'use strict';

const Service = require('webos-service');
const { name } = require('./package.json');
const { register } = require('./service');

register(new Service(name));
