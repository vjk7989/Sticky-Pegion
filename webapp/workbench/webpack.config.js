const path = require('path');

// Module names the host exposes to plugins as window globals (webapp/channels/src/plugins/export.ts).
const externals = {
    react: 'React',
    'react/jsx-runtime': 'ReactJSXRuntime',
    'react/jsx-dev-runtime': 'ReactJSXDevRuntime',
    'react-dom': 'ReactDOM',
    'react-dom/client': 'ReactDOM',
    'react-intl': 'ReactIntl',
    redux: 'Redux',
    'react-redux': 'ReactRedux',
    'react-bootstrap': 'ReactBootstrap',
    'react-router-dom': 'ReactRouterDom',
    'prop-types': 'PropTypes',
    luxon: 'Luxon',
};

module.exports = {
    entry: './src/index.tsx',
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: 'main.js',
    },
    resolve: {
        extensions: ['.ts', '.tsx', '.js', '.jsx'],
    },
    externals,
    devtool: false,
    module: {
        rules: [
            {
                test: /\.(js|jsx|ts|tsx)$/,
                exclude: /node_modules/,
                use: 'babel-loader',
            },
        ],
    },
};
